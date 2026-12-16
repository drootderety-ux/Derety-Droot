import { Prisma, type Payment } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { proUntilAfter } from "@/lib/billing/pro-until";
import { checkPromo, isPromoType, type PromoData } from "@/lib/billing/promo";
import {
  accessFromChains,
  auditEntryToRecord,
  buildChains,
  grantToRecord,
  partialRefundDelta,
  readMeta,
  rechainAfterRemoval,
  type GrantRecord,
} from "@/lib/billing/chain-accounting";
import { ApiError } from "@/lib/api-error";

/**
 * Transactional Pro grant — the single writer for completed payments.
 * Idempotency anchors: Payment.providerOrderId is unique, so a repeated
 * capture or a duplicate webhook for the same order can never extend
 * proUntil twice. Promo reservation is optimistic inside the same
 * transaction, so maxUses can never be exceeded.
 */

export const REFUND_ACCESS_NOTE =
  "Refunded — access recomputed from the remaining paid periods (owner review round 4: a refund cuts exactly its own period).";

export interface PurchaseIntent {
  userId: string;
  plan: string;
  // "paypal" | "manual" | "mock"
  provider: string;
  providerOrderId: string;
  providerEventId: string | null;
  amountCents: number;
  currency: string;
  /** Base plan period from PRICING; promo days are added inside the transaction. */
  basePeriodDays: number;
  promoCode: string | null;
  /**
   * Promo terms frozen at PayPal-order creation (owner review round 3): the
   * order keeps its promised period even if the code expires or exhausts
   * before capture. When absent (old/manual orders), the promo is
   * revalidated inside the transaction as before.
   */
  frozenPromo?: FrozenPromo | null;
  now: Date;
}

export type GrantStatus = "GRANTED" | "ALREADY_PROCESSED";

/** Promo terms frozen at order creation — see PurchaseIntent.frozenPromo. */
export interface FrozenPromo {
  code: string;
  /** EXTRA_DAYS bonus promised at order creation; 0 for other promo types. */
  extraDays: number;
}

export interface GrantResult {
  status: GrantStatus;
  payment: Payment;
  /** Set when this call extended the period. */
  proUntil?: Date;
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

async function grantInTransaction(
  tx: Prisma.TransactionClient,
  intent: PurchaseIntent
): Promise<GrantResult> {
  // Stage 14 fix 3: a purchase changes plan/proUntil, so it takes the same
  // User-row FOR UPDATE lock refunds, manual grants and revokes use — as
  // the first row lock of the transaction (consistent order, no deadlocks).
  // Without it a purchase concurrent with a refund or another purchase
  // could read a stale proUntil and overwrite the other's write.
  await lockUserRow(tx, intent.userId);

  const existing = await tx.payment.findUnique({ where: { providerOrderId: intent.providerOrderId } });
  if (existing) return { status: "ALREADY_PROCESSED", payment: existing };

  // Promo reservation decides the extra days inside the same transaction: a
  // lapsed/exhausted promo grants the base period only — the paid amount is
  // still honored, and the reason lands in payment.meta + audit meta.
  let promoExtraDays = 0;
  let promoSkipped: string | null = null;
  let promoOverdrawn = false;
  if (intent.frozenPromo) {
    // Owner review round 3 (price freeze): the promo was validated ONCE at
    // order creation, so lapsing/exhaustion afterwards never changes the
    // agreed terms — the client paid the frozen amount and receives the
    // frozen period. usedCount is still reserved atomically here and can
    // never run twice for the same order (the whole grant executes at most
    // once per unique providerOrderId). A lost race against another order
    // consuming the last use is recorded as promoOverdrawn, not blocking:
    // maxUses is never exceeded, and no payment is left without a result.
    promoExtraDays = intent.frozenPromo.extraDays;
    const promo = await tx.promoCode.findUnique({ where: { code: intent.frozenPromo.code } });
    if (promo && isPromoType(promo.type)) {
      // Bounded optimistic reservation: never increment past maxUses.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (promo.maxUses !== null && promo.usedCount >= promo.maxUses) {
          promoOverdrawn = true;
          break;
        }
        const reserved = await tx.promoCode.updateMany({
          where: { code: promo.code, usedCount: promo.usedCount },
          data: { usedCount: { increment: 1 } },
        });
        if (reserved.count > 0) break;
        // Lost a concurrent increment — re-read and retry within bounds.
        const fresh = await tx.promoCode.findUnique({ where: { code: promo.code } });
        if (!fresh) break;
        promo.usedCount = fresh.usedCount;
        if (attempt === 2) promoOverdrawn = true;
      }
    }
  } else if (intent.promoCode) {
    const promo = await tx.promoCode.findUnique({ where: { code: intent.promoCode } });
    const rejection = promo && isPromoType(promo.type) ? checkPromo(promo as PromoData, intent.now) : "PROMO_NOT_FOUND";
    if (rejection || !promo) {
      promoSkipped = rejection ?? "PROMO_NOT_FOUND";
    } else {
      const reserved = await tx.promoCode.updateMany({
        where: { code: promo.code, usedCount: promo.usedCount },
        data: { usedCount: { increment: 1 } },
      });
      if (reserved.count === 0) {
        promoSkipped = "PROMO_EXHAUSTED";
      } else if (promo.type === "EXTRA_DAYS") {
        promoExtraDays = promo.value;
      }
    }
  }
  const periodDays = intent.basePeriodDays + promoExtraDays;

  const user = await tx.user.findUnique({
    where: { id: intent.userId },
    select: { proUntil: true },
  });
  if (!user) {
    throw new ApiError(404, "NOT_FOUND", "User not found.");
  }
  // Owner review item 7: remember what proUntil was BEFORE this purchase —
  // a later refund restores exactly this value (period stacking survives:
  // the refund of purchase N returns the user to where purchase N-1 left them).
  const previousProUntil = user.proUntil;
  const proUntil = proUntilAfter(user.proUntil, intent.now, periodDays);

  const payment = await tx.payment.create({
    data: {
      userId: intent.userId,
      provider: intent.provider,
      providerOrderId: intent.providerOrderId,
      providerEventId: intent.providerEventId,
      plan: intent.plan,
      amountCents: intent.amountCents,
      currency: intent.currency,
      periodDays,
      status: "COMPLETED",
      meta: {
        promoCode: intent.promoCode,
        promoSkipped,
        promoOverdrawn: promoOverdrawn || undefined,
        previousProUntil: previousProUntil ? previousProUntil.toISOString() : null,
        // Owner review round 4: the period END this purchase granted. A later
        // refund recomputes access as the latest remaining grantedProUntil
        // across the user's still-paid payments — so refunding one purchase
        // can never erase access paid for by another.
        grantedProUntil: proUntil.toISOString(),
      },
    },
  });
  await tx.user.update({
    where: { id: intent.userId },
    data: { plan: "PRO", proUntil },
  });
  await logAudit(tx, {
    actorUserId: intent.userId,
    targetUserId: intent.userId,
    action: "PAYMENT_COMPLETED",
    meta: {
      provider: intent.provider,
      plan: intent.plan,
      amountCents: intent.amountCents,
      periodDays,
      promoCode: intent.promoCode,
      promoSkipped,
      promoOverdrawn: promoOverdrawn || undefined,
      providerOrderId: intent.providerOrderId,
      proUntil: proUntil.toISOString(),
    },
  });

  return { status: "GRANTED", payment, proUntil };
}

export async function completeProPurchase(intent: PurchaseIntent): Promise<GrantResult> {
  try {
    return await prisma.$transaction((tx) => grantInTransaction(tx, intent));
  } catch (error) {
    if (isUniqueViolation(error)) {
      // Two concurrent grants for the same order: the winner extended the
      // period, this call must not extend it a second time.
      const existing = await prisma.payment.findUnique({ where: { providerOrderId: intent.providerOrderId } });
      if (existing) return { status: "ALREADY_PROCESSED", payment: existing };
    }
    throw error;
  }
}

export type RefundStatus = "REFUNDED" | "ALREADY_PROCESSED" | "PAYMENT_NOT_FOUND" | "NOT_REFUNDABLE";

export interface RefundEvent {
  providerOrderId: string;
  providerEventId: string;
  /**
   * Refunded amount for THIS event in cents (the delta when PayPal reports
   * partials). Required: stage 14 fix 4 — a full refund is never inferred
   * from a missing amount. Unprocessable payloads (no parseable amount) are
   * rejected by the webhook layer with a PAYMENT_REFUND_UNPROCESSABLE audit
   * entry and must never reach this function.
   */
  amountCents: number;
  now: Date;
}

export interface MismatchRecord {
  userId: string;
  plan: string;
  provider: string;
  providerOrderId: string;
  providerEventId: string | null;
  promoCode: string | null;
  amountCents: number;
  currency: string;
  expectedCents: number;
  expectedCurrency: string;
  now: Date;
}

/**
 * Owner review item 10: a captured amount/currency that does not match the
 * expected price must not grant Pro. The payment is recorded with status
 * MISMATCH (idempotent by providerOrderId, same anchor as a normal grant),
 * the audit log gets PAYMENT_AMOUNT_MISMATCH, and the mismatch is logged to
 * the console for the operator.
 */
export async function recordAmountMismatch(record: MismatchRecord): Promise<"RECORDED" | "ALREADY_PROCESSED"> {
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.payment.findUnique({ where: { providerOrderId: record.providerOrderId } });
      if (existing) return "ALREADY_PROCESSED";

      await tx.payment.create({
        data: {
          userId: record.userId,
          provider: record.provider,
          providerOrderId: record.providerOrderId,
          providerEventId: record.providerEventId,
          plan: record.plan,
          amountCents: record.amountCents,
          currency: record.currency,
          periodDays: 0,
          status: "MISMATCH",
          meta: {
            promoCode: record.promoCode,
            expectedCents: record.expectedCents,
            expectedCurrency: record.expectedCurrency,
            capturedCents: record.amountCents,
            capturedCurrency: record.currency,
          },
        },
      });
      await logAudit(tx, {
        actorUserId: null,
        targetUserId: record.userId,
        action: "PAYMENT_AMOUNT_MISMATCH",
        meta: {
          providerOrderId: record.providerOrderId,
          providerEventId: record.providerEventId,
          plan: record.plan,
          expectedCents: record.expectedCents,
          expectedCurrency: record.expectedCurrency,
          capturedCents: record.amountCents,
          capturedCurrency: record.currency,
          promoCode: record.promoCode,
        },
      });
      return "RECORDED";
    });
  } catch (error) {
    if (isUniqueViolation(error)) return "ALREADY_PROCESSED";
    throw error;
  }
}


/**
 * Serialize access recomputes per user (owner addendum #3, stage 14 fixes
 * 2+3): lock the User row FOR UPDATE as the FIRST row lock of every
 * transaction that reads or changes plan/proUntil — refunds, purchases,
 * manual grants and revokes queue up here instead of racing each other.
 * One lock per transaction, always taken before anything else is read for
 * a decision — the consistent ordering rules out deadlocks.
 */
export async function lockUserRow(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
}

/**
 * Chain-based refund accounting (stage 12, owner rule B refined for gaps).
 *
 * Every Pro grant — a completed Payment (paid or manual, meta.grantedProUntil)
 * or a legacy ADMIN_GRANT_PRO audit entry — is a record of (days, end) with
 * interval [end − days, end]. Grants whose intervals overlap or abut form
 * one CHAIN. A refund (full or partial delta) removes exactly the computed
 * days from the refunded payment's chain; the chain is re-anchored at its
 * ORIGINAL start (min start over all grants originally in the chain,
 * refunded ones included). Chains granted AFTER a gap — their intervals
 * start after the refunded chain's end — are untouched (the owner's
 * counterexample: refunding a lapsed January payment must not eat a
 * February manual grant). After the removal, every SURVIVING grant of the
 * affected chain gets its effective end rewritten into meta.grantedProUntil
 * (original chain start + packed surviving days — owner addendum #1), so a
 * later purchase overlapping a stale stored interval can never be wrongly
 * merged into the chain. proUntil' = max over chains of their new ends,
 * floored at the refund time; with no surviving access the user drops to
 * FREE (proUntil null). Accounting is in DAYS, not calendar blocks, so the
 * outcome does not depend on refund order — chains are recomputed from the
 * surviving records every time.
 *
 * Idempotency (owner addendum #2): every processed refund event id is
 * appended to meta.refundEventIds of the refunded payment (partial refunds
 * send several distinct events); an id already on record short-circuits to
 * ALREADY_PROCESSED. A payment whose refund is only PARTIAL stays
 * status COMPLETED — its remaining days keep counting; it becomes REFUNDED
 * only when the cumulative refunded total covers the full amount.
 *
 * Manual grants (provider "manual") are never refund targets: their
 * processing returns NOT_REFUNDABLE — a status mapped like
 * ALREADY_PROCESSED (a 2xx "handled" answer to PayPal): PayPal can only
 * refund money it captured, so a refund event against a manual row is an
 * anomaly to ignore, not to retry.
 *
 * Legacy or unreliable records (periodDays <= 0, or meta.grantedProUntil
 * missing/unparseable) are never guessed at — no 30-day fallback, annual
 * plans exist: the PayPal money fact is recorded (status REFUNDED +
 * meta.refundNeedsManualReview with a reason + audit entry) but access is
 * NOT recomputed. The same applies when any OTHER surviving grant of the
 * target's chain is unreliable — the chain recompute is only safe when
 * every grant in the chain has days + end.
 */
export async function processRefundEvent(event: RefundEvent): Promise<RefundStatus> {
  try {
    return await prisma.$transaction(async (tx) => {
      // Lightweight lookup only to resolve the lock target — the user id.
      const paymentRef = await tx.payment.findUnique({
        where: { providerOrderId: event.providerOrderId },
        select: { userId: true },
      });
      if (!paymentRef) return "PAYMENT_NOT_FOUND";

      // Stage 14 fix 2: the User-row lock is the first row lock of the
      // transaction. Payment state and idempotency are only decided on
      // data read AFTER the lock, so two concurrent events for the same
      // payment can never both pass on stale meta — the second one
      // re-reads the committed refund facts and short-circuits.
      await lockUserRow(tx, paymentRef.userId);

      const payment = await tx.payment.findUnique({ where: { providerOrderId: event.providerOrderId } });
      if (!payment) return "PAYMENT_NOT_FOUND";

      const paymentMeta = readMeta(payment.meta);
      const processedEventIds = Array.isArray(paymentMeta.refundEventIds)
        ? (paymentMeta.refundEventIds as unknown[]).filter((id): id is string => typeof id === "string")
        : [];
      // providerEventId is the idempotency anchor for refund events — any
      // event already on record (own capture or an earlier refund event)
      // is a replay.
      if (
        payment.status === "REFUNDED" ||
        payment.providerEventId === event.providerEventId ||
        processedEventIds.includes(event.providerEventId)
      ) {
        return "ALREADY_PROCESSED";
      }

      // Manual grants never took money through PayPal; a refund event for
      // one is an anomaly — do not touch access (owner requirement).
      if (payment.provider === "manual") return "NOT_REFUNDABLE";

      await lockUserRow(tx, payment.userId);

      const { records: grantRecords, paidRowsById } = await collectGrantRecords(tx, payment.userId);
      const target = grantToRecord(payment);

      // Partial refund math from the CUMULATIVE refunded total (owner
      // decision): rounding never drifts across multiple partial events.
      // The event amount is required — a full refund is never inferred from
      // a missing one (stage 14 fix 4).
      const eventAmountCents = event.amountCents;
      const { targetDays, delta, refundedTotal } = partialRefundDelta({
        periodDays: payment.periodDays,
        amountCents: payment.amountCents,
        meta: payment.meta,
        eventAmountCents,
      });
      const fullyRefunded = refundedTotal >= payment.amountCents;

      const unreliableReason =
        payment.periodDays <= 0
          ? `periodDays ${payment.periodDays} — the granted period cannot be reconstructed`
          : !reliableEnd(payment)
            ? "meta.grantedProUntil is missing or unparseable"
            : null;

      // Gather the target's ORIGINAL chain (before any rewrite).
      // grantRecords already includes the refunded payment — its row is
      // still COMPLETED at read time and its FULL interval is exactly what
      // defines the original chain (appending `target` again would
      // double-count its days). An unreliable target never enters a chain
      // (buildChains excludes it), which routes the legacy path below.
      const chainsWithTarget = buildChains(grantRecords);
      const targetChain = chainsWithTarget.find((chain) =>
        chain.grants.some((grant) => grant.key === target.key)
      );
      // Unreliable records (periodDays <= 0, or grantedProUntil missing /
      // unparseable) have no provable interval: their start would be ≥ their
      // creation and their end is unbounded, so they can never be shown to
      // sit OUTSIDE the target's chain. A recompute is only safe when every
      // grant it touches has days + end — flag for a human instead.
      const unreliableGrants = grantRecords.filter((record) => !record.reliable);
      const chainHasUnreliable =
        unreliableReason !== null ||
        unreliableGrants.length > 0 ||
        targetChain === undefined;

      let proUntilAfterRefund: Date | null = null;
      let planNow: "PRO" | "FREE" = "FREE";
      // Stage 14 fix 1: a zero-delta partial refund removes no days — the
      // recompute AND the user update are skipped entirely, access stays
      // exactly as it is; the money fact and audit are still recorded.
      let accessChanged = false;
      // The refunded payment's own rewritten effective end (owner addendum
      // #1) — set when the chain recompute ran, persisted in its meta.
      let targetEffectiveEndMs: number | null = null;

      if (chainHasUnreliable) {
        // Legacy/unreliable data: record the PayPal money fact, flag for a
        // human, never guess the period (annual plans exist) and never
        // recompute access from data that cannot be measured.
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: "REFUNDED",
            providerEventId: payment.providerEventId ?? event.providerEventId,
            meta: {
              ...paymentMeta,
              refundedAt: event.now.toISOString(),
              refundEventIds: [...processedEventIds, event.providerEventId],
              refundedAmountCents: refundedTotal,
              removedDays: targetDays,
              refundNeedsManualReview: true,
              refundNeedsManualReviewReason: unreliableReason ?? "chain contains an unreliable grant",
              accessNote: REFUND_ACCESS_NOTE,
            },
          },
        });
        await logAudit(tx, {
          actorUserId: null,
          targetUserId: payment.userId,
          action: "PAYMENT_REFUNDED",
          meta: {
            providerOrderId: payment.providerOrderId,
            providerEventId: event.providerEventId,
            amountCents: eventAmountCents,
            refundNeedsManualReview: true,
            reason: unreliableReason ?? "chain contains an unreliable grant",
            accessNote: REFUND_ACCESS_NOTE,
          },
        });
        return "REFUNDED";
      }

      if (delta > 0 && targetChain) {
        // Days removed from the target's chain, chain re-anchored at its
        // original start; surviving grants are packed back-to-back and each
        // survivor's stored meta.grantedProUntil is rewritten to its new
        // effective end (owner addendum #1 — stale intervals must not merge
        // with later purchases).
        const effectiveEnds = rechainAfterRemoval(targetChain, target, delta);
        targetEffectiveEndMs = effectiveEnds.get(target.key) ?? null;
        for (const grant of targetChain.grants) {
          const effectiveEnd = effectiveEnds.get(grant.key);
          if (effectiveEnd === undefined) continue; // grant fully consumed
          if (grant.fromAudit) continue; // audit-sourced grant has no Payment row
          await rewriteGrantInterval(tx, paidRowsById, grant.paymentId!, effectiveEnd);
        }

        // Recompute access from ALL chains over the in-memory records —
        // every survivor of the affected chain carries its freshly computed
        // effective end (matching the meta.grantedProUntil rewrites above),
        // the refunded payment is reduced to its surviving days, and every
        // untouched later chain keeps its stored interval. A DB re-read
        // here would race: the rewrites' visibility is not guaranteed
        // mid-transaction.
        const survivorRecords = grantRecords.map((record) => {
          if (record.key === target.key) {
            return { ...record, removedDays: targetDays, endMs: effectiveEnds.get(record.key) ?? record.endMs };
          }
          const effectiveEnd = effectiveEnds.get(record.key);
          if (effectiveEnd !== undefined) return { ...record, endMs: effectiveEnd };
          return record; // not in the affected chain
        });
        const allChains = buildChains(survivorRecords);
        const latest = accessFromChains(allChains, event.now.getTime());
        proUntilAfterRefund = latest === null ? null : new Date(latest);
        planNow = proUntilAfterRefund ? "PRO" : "FREE";
        accessChanged = true;
      } else if (delta <= 0) {
        // Zero-delta refund: record the ACTUAL current access in the meta —
        // plan/proUntil are read, not written, so the audit reflects an
        // untouched access instead of a defaulted FREE/null.
        const currentUser = await tx.user.findUnique({
          where: { id: payment.userId },
          select: { plan: true, proUntil: true },
        });
        planNow = currentUser?.plan === "PRO" ? "PRO" : "FREE";
        proUntilAfterRefund = currentUser?.proUntil ?? null;
      }

      const meta = {
        ...paymentMeta,
        // A partially refunded target keeps its (rewritten) effective end
        // consistent with the interval rewrite performed above; a fully
        // refunded row is excluded from chains by status, so its stored
        // end no longer matters.
        grantedProUntil:
          targetEffectiveEndMs !== null
            ? new Date(targetEffectiveEndMs).toISOString()
            : (paymentMeta.grantedProUntil as string | undefined),
        refundedAt: event.now.toISOString(),
        refundEventIds: [...processedEventIds, event.providerEventId],
        refundedAmountCents: refundedTotal,
        removedDays: targetDays,
        accessNote: REFUND_ACCESS_NOTE,
        proUntilAfterRefund: proUntilAfterRefund ? proUntilAfterRefund.toISOString() : null,
        planAfterRefund: planNow,
      };
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          // Partial refunds keep the payment COMPLETED — its remaining
          // days must keep counting; REFUNDED only when fully covered.
          status: fullyRefunded ? "REFUNDED" : "COMPLETED",
          providerEventId: payment.providerEventId ?? event.providerEventId,
          meta,
        },
      });
      // Stage 14 fix 1: the user write happens only when the recompute
      // actually changed access — a zero-delta refund never touches
      // plan/proUntil (and never drops the user to the defaulted FREE/null).
      if (accessChanged) {
        await tx.user.update({
          where: { id: payment.userId },
          data: { plan: planNow, proUntil: proUntilAfterRefund },
        });
      }
      await logAudit(tx, {
        actorUserId: null,
        targetUserId: payment.userId,
        action: "PAYMENT_REFUNDED",
        meta: {
          providerOrderId: payment.providerOrderId,
          providerEventId: event.providerEventId,
          amountCents: eventAmountCents,
          removedDays: delta,
          fullyRefunded,
          accessUnchanged: !accessChanged,
          proUntilAfterRefund: proUntilAfterRefund ? proUntilAfterRefund.toISOString() : null,
          planAfterRefund: planNow,
          accessNote: REFUND_ACCESS_NOTE,
        },
      });
      return "REFUNDED";
    });
  } catch (error) {
    if (isUniqueViolation(error)) return "ALREADY_PROCESSED";
    throw error;
  }
}

function reliableEnd(payment: Payment): boolean {
  const meta = readMeta(payment.meta);
  const raw = meta.grantedProUntil;
  return typeof raw === "string" && !Number.isNaN(new Date(raw).getTime());
}

/**
 * Grants of one user for chain construction: completed Payment rows plus
 * legacy ADMIN_GRANT_PRO audit entries (owner addendum #4). Dedupe rule
 * (documented, owner-approved choice): a manual Payment row records the id
 * of the audit entry it backfills in meta.auditEntryId at creation, and an
 * audit entry is skipped when such a Payment row exists — the Payment row
 * represents the grant, the audit entry does not count twice. Returns the
 * reconstructed records plus the raw rows by id (refund interval rewrites
 * merge fresh meta on top of them).
 */
async function collectGrantRecords(
  tx: Prisma.TransactionClient,
  userId: string
): Promise<{ records: GrantRecord[]; paidRowsById: Map<string, Payment> }> {
  const paidRows = await tx.payment.findMany({
    where: { userId, status: "COMPLETED" },
  });
  const backfilledAuditIds = new Set(
    paidRows
      .map((row) => readMeta(row.meta).auditEntryId)
      .filter((id): id is string => typeof id === "string")
  );
  const auditEntries = await tx.auditLog.findMany({
    where: { targetUserId: userId, action: "ADMIN_GRANT_PRO" },
  });
  const auditRecords = auditEntries
    .filter((entry) => !backfilledAuditIds.has(entry.id))
    .map(auditEntryToRecord)
    .filter((record): record is GrantRecord => record !== null);
  return {
    records: [...paidRows.map(grantToRecord), ...auditRecords],
    paidRowsById: new Map(paidRows.map((row) => [row.id, row])),
  };
}

/**
 * Interval rewrite for one surviving grant (owner addendum #1): the stored
 * meta.grantedProUntil becomes the grant's effective end after the recompute.
 */
async function rewriteGrantInterval(
  tx: Prisma.TransactionClient,
  paidRowsById: Map<string, Payment>,
  paymentId: string,
  effectiveEndMs: number
): Promise<void> {
  const row = paidRowsById.get(paymentId);
  await tx.payment.update({
    where: { id: paymentId },
    data: {
      meta: {
        ...readMeta(row?.meta),
        grantedProUntil: new Date(effectiveEndMs).toISOString(),
      },
    },
  });
}

/**
 * Stage 14 fix 4: an unprocessable refund event is never a guess and never
 * a silent drop — the event id, ids it carried, and the reason are recorded
 * in the audit log (action PAYMENT_REFUND_UNPROCESSABLE). The webhook layer
 * answers 2xx so PayPal stops retrying, and access is untouched.
 */
export async function recordRefundUnprocessable(input: {
  eventId: string;
  refundId: string;
  orderId: string | null;
  captureId: string | null;
  reason: "missing amount" | "missing order id";
}): Promise<void> {
  await logAudit(prisma, {
    actorUserId: null,
    targetUserId: null,
    action: "PAYMENT_REFUND_UNPROCESSABLE",
    meta: {
      eventId: input.eventId,
      refundId: input.refundId,
      orderId: input.orderId,
      captureId: input.captureId,
      reason: input.reason,
    },
  });
}

/**
 * Stage 14 fix 4 fallback: a real PayPal Sandbox PAYMENT.CAPTURE.REFUNDED
 * payload carries supplementary_data.related_ids.order_id, so that is the
 * primary refund-to-payment key. If a payload shape omits it but carries a
 * capture id, resolve the payment by the capture id the capture route
 * stored in providerEventId (see capture/route.ts). Webhook-granted
 * payments store the webhook event id there and cannot be resolved this
 * way — such payloads stay unprocessable.
 */
export async function resolveRefundOrderIdByCaptureId(captureId: string): Promise<string | null> {
  if (!captureId) return null;
  const row = await prisma.payment.findFirst({
    where: { provider: "paypal", providerEventId: captureId },
    select: { providerOrderId: true },
  });
  return row?.providerOrderId ?? null;
}
