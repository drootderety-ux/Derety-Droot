import type { Payment } from "@prisma/client";

/**
 * Chain-based access accounting (stage 12, owner rule B refined for gaps).
 *
 * Every Pro grant — a completed Payment row or a legacy ADMIN_GRANT_PRO
 * audit entry — is a record of (days, end). Its interval is
 * [end − days, end]. Intervals that overlap or abut belong to one CHAIN.
 *
 * A refund removes days from the refunded payment's chain only; the chain
 * is re-anchored at its ORIGINAL start (min start over all grants
 * originally in the chain). Chains granted AFTER a gap — their intervals
 * start after the refunded chain's end — are untouched. Access is the max
 * chain end, floored at "now": a chain whose new end is in the past
 * contributes nothing.
 *
 * Grants are accounted in DAYS, not calendar blocks, so subtracting a
 * payment's days always yields the same total regardless of refund order —
 * chains are recomputed from the surviving records each time.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** A single Pro grant reconstructed from a Payment row or an audit entry. */
export interface GrantRecord {
  /** Unique key for dedup and refund-target identity. */
  key: string;
  /** Payment row id when the grant comes from a Payment; null for audit-sourced grants. */
  paymentId: string | null;
  /** Total granted days (promo extra days included). */
  days: number;
  /** Period end (meta.grantedProUntil or audit meta.proUntil). */
  endMs: number;
  /** Days already removed by earlier partial refunds. */
  removedDays: number;
  /** Grant data is reliable enough to include in a chain recompute. */
  reliable: boolean;
  /** True for audit-sourced legacy grants (never refund targets). */
  fromAudit: boolean;
}

/** A merged run of overlapping/abutting grant intervals. */
export interface GrantChain {
  /** Original min start over all grants in the chain. */
  startMs: number;
  grants: GrantRecord[];
}

export function readMeta(meta: unknown): Record<string, unknown> {
  return typeof meta === "object" && meta !== null ? (meta as Record<string, unknown>) : {};
}

function parseMs(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Surviving days of a grant: periodDays minus what earlier partial refunds removed. */
export function survivingDays(grant: GrantRecord): number {
  return Math.max(0, grant.days - grant.removedDays);
}

export function grantToRecord(payment: Payment): GrantRecord {
  const meta = readMeta(payment.meta);
  const endMs = parseMs(meta.grantedProUntil);
  const reliable = payment.periodDays > 0 && endMs !== null;
  return {
    key: `payment:${payment.id}`,
    paymentId: payment.id,
    days: payment.periodDays,
    endMs: endMs ?? 0,
    removedDays: asNumber(meta.removedDays) ?? 0,
    reliable,
    fromAudit: false,
  };
}

/**
 * Reconstructs a grant from a legacy ADMIN_GRANT_PRO audit entry — grants
 * that predate the manual Payment-row representation. Interval:
 * [proUntil − periodDays, proUntil].
 */
export function auditEntryToRecord(entry: {
  id: string;
  meta: unknown;
}): GrantRecord | null {
  const meta = readMeta(entry.meta);
  const periodDays = asNumber(meta.periodDays);
  const endMs = parseMs(meta.proUntil);
  if (periodDays === null || periodDays <= 0 || endMs === null) return null;
  return {
    key: `audit:${entry.id}`,
    paymentId: null,
    days: periodDays,
    endMs,
    removedDays: 0,
    reliable: true,
    fromAudit: true,
  };
}

/** True when intervals overlap or abut (share an endpoint). */
function abuts(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

/**
 * Merges reliable grant records into chains ordered by start. Records with
 * no surviving days (fully refunded, or zero-day mismatch rows) grant
 * nothing and are excluded; unreliable records (legacy data that cannot be
 * measured) are excluded too.
 */
export function buildChains(grants: GrantRecord[]): GrantChain[] {
  const usable = grants
    .filter((grant) => grant.reliable && survivingDays(grant) > 0)
    .map((grant) => ({
      grant,
      startMs: grant.endMs - survivingDays(grant) * DAY_MS,
    }))
    .sort((a, b) => a.startMs - b.startMs || a.grant.endMs - b.grant.endMs);

  const chains: GrantChain[] = [];
  for (const { grant, startMs } of usable) {
    const last = chains[chains.length - 1];
    const lastEnd = last
      ? Math.max(...last.grants.map((g) => g.endMs))
      : Number.NEGATIVE_INFINITY;
    if (last && abuts(startMs, grant.endMs, last.startMs, lastEnd)) {
      last.grants.push(grant);
    } else {
      chains.push({ startMs, grants: [grant] });
    }
  }
  return chains;
}

/**
 * Reconstructs a grant's interval start from its SURVIVING days. Used when
 * rewriting stored effective intervals after a recompute (addendum #1).
 */
export function grantStartMs(grant: GrantRecord): number {
  return grant.endMs - survivingDays(grant) * DAY_MS;
}

/**
 * Rechains after removing `removedDelta` days from `target`'s chain and
 * returns the effective end for every grant in that chain: the chain runs
 * from its ORIGINAL start and surviving days are packed back-to-back from
 * there (owner rule B step 3 + addendum #1: stored intervals must reflect
 * the post-refund reality, or a later purchase overlapping a stale interval
 * would be wrongly merged into the chain).
 */
export function rechainAfterRemoval(
  chain: GrantChain,
  target: GrantRecord,
  removedDelta: number
): Map<string, number> {
  const targetGrant = chain.grants.find((grant) => grant.key === target.key);
  if (!targetGrant) throw new Error("refund target is not in its own chain");

  const effectiveEnds = new Map<string, number>();
  const anchor = chain.startMs;
  let cursor = anchor;
  for (const grant of chain.grants) {
    const days = survivingDays(grant) - (grant.key === target.key ? removedDelta : 0);
    if (days > 0) {
      cursor += days * DAY_MS;
      effectiveEnds.set(grant.key, cursor);
    }
  }
  return effectiveEnds;
}

/**
 * Access after recompute: the latest chain end still in the future at
 * refund time, or null when nothing survives (plan FREE). Never extends
 * access beyond what surviving days justify.
 */
export function accessFromChains(chains: GrantChain[], nowMs: number): number | null {
  let latest: number | null = null;
  for (const chain of chains) {
    const endMs = chainEnd(chain);
    if (endMs !== null && endMs > nowMs && (latest === null || endMs > latest)) {
      latest = endMs;
    }
  }
  return latest;
}

export function chainEnd(chain: GrantChain): number | null {
  let end: number | null = null;
  for (const grant of chain.grants) {
    if (survivingDays(grant) > 0 && (end === null || grant.endMs > end)) end = grant.endMs;
  }
  return end;
}

/**
 * Cumulative partial-refund math (owner-confirmed): targetDays is always
 * computed from the CUMULATIVE refunded total, so multiple partial refunds
 * never accumulate rounding error; each event applies only its delta.
 */
export function partialRefundDelta(payment: {
  periodDays: number;
  amountCents: number;
  meta: unknown;
  eventAmountCents: number;
}): { targetDays: number; delta: number; refundedTotal: number } {
  const meta = readMeta(payment.meta);
  const refundedSoFar = asNumber(meta.refundedAmountCents) ?? 0;
  const removedSoFar = asNumber(meta.removedDays) ?? 0;
  const refundedTotal = refundedSoFar + payment.eventAmountCents;
  const targetDays = Math.floor((payment.periodDays * refundedTotal) / payment.amountCents);
  return { targetDays, delta: targetDays - removedSoFar, refundedTotal };
}
