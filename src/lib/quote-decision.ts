/**
 * Pure approve/reject decision core (ТЗ §4.4): no DB, no clock, no headers.
 * The route handler loads the quote, calls applyDecision and persists the
 * returned update — so the idempotency rules stay unit-testable in vitest.
 *
 * Rules:
 * - A decision can only be made once. When decidedAt is already set, a
 *   repeat request (even with a different decision) never changes the
 *   document — it returns the current state (`kind: "unchanged"`).
 * - Only a SENT document can be decided; DRAFT (and anything else) is
 *   rejected with QUOTE_NOT_SENT.
 * - Approving requires a name; rejecting does not.
 * - After the owner reopens a decided document (decision fields cleared,
 *   status back to SENT), a new decision is possible — the quote simply
 *   passes the SENT checks again.
 */

export type DecisionKind = "APPROVED" | "REJECTED";

export interface DecisionInput {
  decision: DecisionKind;
  decisionByName: string | null;
  decisionComment: string | null;
  decisionIp: string | null;
  decisionUserAgent: string | null;
}

/** The fields the decision logic needs from the Quote row. */
export interface DecisionableQuote {
  status: string;
  decidedAt: Date | null;
  decisionByName?: string | null;
  decisionComment?: string | null;
}

export type DecisionUpdate = {
  status: DecisionKind;
  decidedAt: Date;
  decisionByName: string | null;
  decisionComment: string | null;
  decisionIp: string | null;
  decisionUserAgent: string | null;
};

export type DecisionOutcome =
  | { kind: "applied"; update: DecisionUpdate; eventType: DecisionKind }
  | {
      kind: "unchanged";
      status: DecisionKind;
      decidedAt: Date;
      decisionByName: string | null;
      decisionComment: string | null;
    }
  | { kind: "error"; code: "QUOTE_NOT_SENT" | "DECISION_NAME_REQUIRED"; message: string };

export function applyDecision(quote: DecisionableQuote, input: DecisionInput, now: Date): DecisionOutcome {
  // Idempotency first: a decided document is frozen for the client side.
  if (quote.decidedAt && (quote.status === "APPROVED" || quote.status === "REJECTED")) {
    return {
      kind: "unchanged",
      // Narrowed by the guard above; the cast keeps the String-typed SQLite column honest.
      status: quote.status as DecisionKind,
      decidedAt: quote.decidedAt,
      decisionByName: quote.decisionByName ?? null,
      decisionComment: quote.decisionComment ?? null,
    };
  }

  if (quote.status !== "SENT") {
    return {
      kind: "error",
      code: "QUOTE_NOT_SENT",
      message: "A decision is only possible on a sent document.",
    };
  }

  const name = input.decisionByName?.trim() || null;
  if (input.decision === "APPROVED" && !name) {
    return {
      kind: "error",
      code: "DECISION_NAME_REQUIRED",
      message: "The approving name is required.",
    };
  }

  const update: DecisionUpdate = {
    status: input.decision,
    decidedAt: now,
    decisionByName: name,
    decisionComment: input.decisionComment?.trim() || null,
    decisionIp: input.decisionIp,
    decisionUserAgent: input.decisionUserAgent,
  };

  return { kind: "applied", update, eventType: input.decision };
}
