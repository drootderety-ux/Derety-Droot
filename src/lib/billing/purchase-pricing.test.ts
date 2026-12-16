import { describe, expect, it } from "vitest";
import { checkCapturedAmount } from "@/lib/billing/purchase-pricing";

describe("checkCapturedAmount (owner review item 10)", () => {
  it("accepts the exact plan price in USD", () => {
    expect(
      checkCapturedAmount("PRO_MONTHLY", null, { amountCents: 900, currency: "USD" })
    ).toEqual({ ok: true });
    expect(
      checkCapturedAmount("PRO_ANNUAL", null, { amountCents: 7900, currency: "USD" })
    ).toEqual({ ok: true });
  });

  it("currency comparison is case-insensitive", () => {
    expect(checkCapturedAmount("PRO_MONTHLY", null, { amountCents: 900, currency: "usd" })).toEqual({ ok: true });
  });

  it("mismatches explicitly when the currency is missing (owner review round 4)", () => {
    // The webhook legacy path used to substitute "USD" — the expectation —
    // for the actual value. A missing currency must be an explicit mismatch.
    expect(
      checkCapturedAmount("PRO_MONTHLY", null, { amountCents: 900, currency: null })
    ).toEqual({ ok: false, expectedCents: 900, expectedCurrency: "USD", actualCents: 900, actualCurrency: "UNKNOWN" });
  });

  it("accepts a percent-off promo-adjusted price", () => {
    const promo = {
      code: "WELCOME10",
      type: "PERCENT_OFF" as const,
      value: 10,
      maxUses: null,
      usedCount: 0,
      expiresAt: null,
      isActive: true,
    };
    // 900 - 10% = 810.
    expect(checkCapturedAmount("PRO_MONTHLY", promo, { amountCents: 810, currency: "USD" })).toEqual({ ok: true });
    expect(
      checkCapturedAmount("PRO_MONTHLY", promo, { amountCents: 900, currency: "USD" })
    ).toEqual({ ok: false, expectedCents: 810, expectedCurrency: "USD", actualCents: 900, actualCurrency: "USD" });
  });

  it("rejects an amount below the plan price (tampering)", () => {
    expect(
      checkCapturedAmount("PRO_MONTHLY", null, { amountCents: 1, currency: "USD" })
    ).toEqual({ ok: false, expectedCents: 900, expectedCurrency: "USD", actualCents: 1, actualCurrency: "USD" });
  });

  it("rejects an amount above the plan price", () => {
    expect(checkCapturedAmount("PRO_ANNUAL", null, { amountCents: 10_000, currency: "USD" }).ok).toBe(false);
  });

  it("rejects a non-USD capture", () => {
    const match = checkCapturedAmount("PRO_MONTHLY", null, { amountCents: 900, currency: "EUR" });
    expect(match).toEqual({
      ok: false,
      expectedCents: 900,
      expectedCurrency: "USD",
      actualCents: 900,
      actualCurrency: "EUR",
    });
  });
});
