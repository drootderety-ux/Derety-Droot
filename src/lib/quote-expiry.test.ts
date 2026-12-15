import { describe, expect, it } from "vitest";
import { countExpiring, expiryState, EXPIRY_SOON_DAYS } from "./quote-expiry";

const NOW = Date.UTC(2026, 11, 15, 12, 0, 0); // 2026-12-15T12:00Z

describe("expiryState", () => {
  it("ignores drafts and documents without a deadline", () => {
    expect(expiryState("DRAFT", new Date(NOW - 1000), NOW)).toEqual({ kind: "ok" });
    expect(expiryState("SENT", null, NOW)).toEqual({ kind: "ok" });
    expect(expiryState("APPROVED", new Date(NOW - 1000), NOW)).toEqual({ kind: "ok" });
  });

  it("marks SENT with a past deadline as expired", () => {
    expect(expiryState("SENT", new Date(NOW - 1), NOW)).toEqual({ kind: "expired" });
    expect(expiryState("SENT", new Date(NOW - 5 * 24 * 60 * 60 * 1000), NOW)).toEqual({ kind: "expired" });
  });

  it("marks SENT inside the reminder window as expiring with days left", () => {
    expect(expiryState("SENT", new Date(NOW + 3 * 24 * 60 * 60 * 1000), NOW)).toEqual({
      kind: "expiring",
      daysLeft: 3,
    });
    // Same instant: ceil keeps "expires today" at 1 day, not 0.
    expect(expiryState("SENT", new Date(NOW + 60 * 1000), NOW)).toEqual({ kind: "expiring", daysLeft: 1 });
  });

  it("stays ok at the window boundary and beyond", () => {
    expect(expiryState("SENT", new Date(NOW + EXPIRY_SOON_DAYS * 24 * 60 * 60 * 1000), NOW)).toEqual({
      kind: "expiring",
      daysLeft: EXPIRY_SOON_DAYS,
    });
    expect(expiryState("SENT", new Date(NOW + (EXPIRY_SOON_DAYS + 1) * 24 * 60 * 60 * 1000), NOW)).toEqual({
      kind: "ok",
    });
  });

  it("accepts ISO strings", () => {
    expect(expiryState("SENT", "2026-12-14T00:00:00.000Z", NOW)).toEqual({ kind: "expired" });
  });

  it("treats an unparseable date as ok, not expired", () => {
    expect(expiryState("SENT", "not-a-date", NOW)).toEqual({ kind: "ok" });
  });
});

describe("countExpiring", () => {
  it("counts only SENT documents that are expired or expiring", () => {
    const day = 24 * 60 * 60 * 1000;
    const quotes = [
      { status: "SENT", validUntil: new Date(NOW - day) }, // expired
      { status: "SENT", validUntil: new Date(NOW + 2 * day) }, // expiring
      { status: "SENT", validUntil: new Date(NOW + 30 * day) }, // ok
      { status: "SENT", validUntil: null }, // ok
      { status: "APPROVED", validUntil: new Date(NOW - day) }, // decided, not reminded
      { status: "DRAFT", validUntil: new Date(NOW - day) }, // not sent
    ];
    expect(countExpiring(quotes, NOW)).toBe(2);
  });
});
