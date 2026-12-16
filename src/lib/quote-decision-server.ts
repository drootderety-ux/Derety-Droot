import { prisma } from "@/lib/prisma";
import { applyDecision, type DecisionInput, type DecisionKind, type DecisionOutcome } from "@/lib/quote-decision";

/**
 * DB-level atomic decision (owner review item 3). The pure applyDecision
 * computes the intended update; the write itself is a conditional
 * updateMany — `where: { id, publicToken, status: "SENT", decidedAt: null,
 * notExpired }` — so two parallel requests can never both land: exactly one
 * sees count 1 and exactly one QUOTE_EVENT row is written. The loser
 * re-reads the row and gets the idempotent response of the current state.
 *
 * Expiry is enforced in the same WHERE clause: an expired document never
 * matches, and the re-read maps it to DOCUMENT_EXPIRED (410).
 */

export interface AtomicDecisionResult {
  outcome: DecisionOutcome;
  /** True when THIS request performed the write (winner). */
  appliedByThisRequest: boolean;
}

export async function applyDecisionAtomic(
  quoteId: string,
  publicToken: string,
  input: DecisionInput,
  now: Date
): Promise<AtomicDecisionResult> {
  // The update the pure logic computed (or its rejection reason).
  const quote = await prisma.quote.findUnique({
    where: { id: quoteId },
    select: { status: true, decidedAt: true, validUntil: true, decisionByName: true, decisionComment: true },
  });
  if (!quote) {
    return { outcome: { kind: "error", code: "QUOTE_NOT_SENT", message: "Document not found." }, appliedByThisRequest: false };
  }
  const planned = applyDecision(quote, input, now);
  if (planned.kind === "error") {
    return { outcome: planned, appliedByThisRequest: false };
  }
  // Already decided (idempotent repeat): answer from the current state, no write.
  if (planned.kind === "unchanged") {
    return { outcome: planned, appliedByThisRequest: false };
  }

  // The conditional update and the event write are one transaction: a
  // decision can never be recorded without its QUOTE_EVENT row (owner
  // review item 3), and a crash between the two leaves no half-state.
  const winner = await prisma.$transaction(async (tx) => {
    const update = await tx.quote.updateMany({
      where: {
        id: quoteId,
        publicToken,
        status: "SENT",
        decidedAt: null,
        // Expiry check in the same atomically-evaluated predicate.
        OR: [{ validUntil: null }, { validUntil: { gt: now } }],
      },
      data: {
        status: planned.update.status,
        decidedAt: planned.update.decidedAt,
        decisionByName: planned.update.decisionByName,
        decisionComment: planned.update.decisionComment,
        decisionIp: planned.update.decisionIp,
        decisionUserAgent: planned.update.decisionUserAgent,
      },
    });
    if (update.count === 0) return false;
    await tx.quoteEvent.create({
      data: {
        quoteId,
        type: planned.eventType,
        meta: { by: planned.update.decisionByName, comment: planned.update.decisionComment },
      },
    });
    return true;
  });

  if (!winner) {
    // Lost the race, expired between load and write, or re-opened by the
    // owner. Re-read and answer from the CURRENT state — never invent one.
    const fresh = await prisma.quote.findUnique({
      where: { id: quoteId },
      select: { status: true, decidedAt: true, validUntil: true, decisionByName: true, decisionComment: true },
    });
    const outcome = fresh
      ? applyDecision(fresh, input, now)
      : { kind: "error" as const, code: "QUOTE_NOT_SENT" as const, message: "Document not found." };
    return { outcome, appliedByThisRequest: false };
  }

  return { outcome: planned, appliedByThisRequest: true };
}

/** Decision response for the applied/unchanged shapes. */
export function decisionResponse(outcome: Extract<DecisionOutcome, { kind: "applied" | "unchanged" }>): Response {
  const decidedAt = outcome.kind === "applied" ? outcome.update.decidedAt : outcome.decidedAt;
  const status: DecisionKind = outcome.kind === "applied" ? outcome.update.status : outcome.status;
  const decisionByName = outcome.kind === "applied" ? outcome.update.decisionByName : outcome.decisionByName;
  const decisionComment = outcome.kind === "applied" ? outcome.update.decisionComment : outcome.decisionComment;
  return Response.json({
    status,
    decidedAt: decidedAt.toISOString(),
    decisionByName,
    decisionComment,
    idempotent: outcome.kind === "unchanged",
  });
}
