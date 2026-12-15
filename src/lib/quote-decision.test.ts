import { describe, expect, it } from "vitest";
import { applyDecision, type DecisionInput } from "./quote-decision";

const NOW = new Date("2026-12-15T12:00:00.000Z");
const LATER = new Date("2026-12-15T13:00:00.000Z");

function baseInput(overrides: Partial<DecisionInput> = {}): DecisionInput {
  return {
    decision: "APPROVED",
    decisionByName: "Jane Client",
    decisionComment: null,
    decisionIp: "203.0.113.7",
    decisionUserAgent: "Mozilla/5.0",
    ...overrides,
  };
}

describe("applyDecision", () => {
  it("applies a decision to a SENT document and records who decided", () => {
    const outcome = applyDecision({ status: "SENT", decidedAt: null }, baseInput(), NOW);

    expect(outcome.kind).toBe("applied");
    if (outcome.kind !== "applied") return;
    expect(outcome.update).toEqual({
      status: "APPROVED",
      decidedAt: NOW,
      decisionByName: "Jane Client",
      decisionComment: null,
      decisionIp: "203.0.113.7",
      decisionUserAgent: "Mozilla/5.0",
    });
    expect(outcome.eventType).toBe("APPROVED");
  });

  it("is idempotent: a repeat decision never changes the document", () => {
    const decidedAt = new Date("2026-12-14T09:00:00.000Z");
    const decided = { status: "APPROVED", decidedAt, decisionByName: "Jane Client" };

    const repeatApprove = applyDecision(decided, baseInput({ decisionByName: "Someone Else" }), LATER);
    const flipToReject = applyDecision(decided, baseInput({ decision: "REJECTED" }), LATER);

    expect(repeatApprove.kind).toBe("unchanged");
    expect(flipToReject.kind).toBe("unchanged");
    if (repeatApprove.kind === "unchanged") {
      expect(repeatApprove.status).toBe("APPROVED");
      expect(repeatApprove.decidedAt).toEqual(decidedAt);
      expect(repeatApprove.decisionByName).toBe("Jane Client");
    }
  });

  it("is idempotent after a REJECTED decision too", () => {
    const outcome = applyDecision(
      { status: "REJECTED", decidedAt: NOW, decisionByName: null },
      baseInput({ decision: "APPROVED", decisionByName: "Jane Client" }),
      LATER
    );
    expect(outcome.kind).toBe("unchanged");
  });

  it("forbids deciding a DRAFT document", () => {
    const outcome = applyDecision({ status: "DRAFT", decidedAt: null }, baseInput(), NOW);
    expect(outcome).toMatchObject({ kind: "error", code: "QUOTE_NOT_SENT" });
  });

  it("requires a name to approve but not to reject", () => {
    const approve = applyDecision({ status: "SENT", decidedAt: null }, baseInput({ decisionByName: "   " }), NOW);
    const reject = applyDecision({ status: "SENT", decidedAt: null }, baseInput({ decision: "REJECTED", decisionByName: null }), NOW);

    expect(approve).toMatchObject({ kind: "error", code: "DECISION_NAME_REQUIRED" });
    expect(reject.kind).toBe("applied");
  });

  it("allows a new decision after the owner reopens the document", () => {
    // Reopen cleared the decision fields and returned the status to SENT.
    const reopened = { status: "SENT", decidedAt: null };

    const first = applyDecision(reopened, baseInput({ decision: "REJECTED", decisionByName: null }), NOW);
    expect(first.kind).toBe("applied");

    const second = applyDecision(reopened, baseInput({ decision: "APPROVED", decisionByName: "Jane Client" }), LATER);
    expect(second.kind).toBe("applied");
    if (second.kind === "applied") {
      expect(second.update.status).toBe("APPROVED");
      expect(second.update.decidedAt).toEqual(LATER);
    }
  });

  it("trims the name and comment", () => {
    const outcome = applyDecision(
      { status: "SENT", decidedAt: null },
      baseInput({ decisionByName: "  Jane Client  ", decisionComment: " Looks good " }),
      NOW
    );
    if (outcome.kind !== "applied") throw new Error("expected applied");
    expect(outcome.update.decisionByName).toBe("Jane Client");
    expect(outcome.update.decisionComment).toBe("Looks good");
  });
});
