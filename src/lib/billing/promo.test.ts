import { describe, expect, it } from "vitest";
import { applyPromo, checkPromo, type PromoData } from "@/lib/billing/promo";

const NOW = new Date("2026-12-15T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function promo(overrides: Partial<PromoData> = {}): PromoData {
  return {
    code: "TEST",
    type: "EXTRA_DAYS",
    value: 7,
    maxUses: null,
    usedCount: 0,
    expiresAt: null,
    isActive: true,
    ...overrides,
  };
}

describe("checkPromo", () => {
  it("accepts a valid promo", () => {
    expect(checkPromo(promo(), NOW)).toBeNull();
  });

  it("rejects a missing promo", () => {
    expect(checkPromo(null, NOW)).toBe("PROMO_NOT_FOUND");
  });

  it("rejects an inactive promo", () => {
    expect(checkPromo(promo({ isActive: false }), NOW)).toBe("PROMO_INACTIVE");
  });

  it("rejects an expired promo", () => {
    const expired = promo({ expiresAt: new Date(NOW.getTime() - DAY_MS) });
    expect(checkPromo(expired, NOW)).toBe("PROMO_EXPIRED");
  });

  it("accepts a promo expiring later today is not rejected", () => {
    const later = promo({ expiresAt: new Date(NOW.getTime() + DAY_MS) });
    expect(checkPromo(later, NOW)).toBeNull();
  });

  it("rejects a promo with maxUses reached", () => {
    expect(checkPromo(promo({ maxUses: 5, usedCount: 5 }), NOW)).toBe("PROMO_EXHAUSTED");
  });

  it("accepts a promo below its maxUses", () => {
    expect(checkPromo(promo({ maxUses: 5, usedCount: 4 }), NOW)).toBeNull();
  });

  it("accepts unlimited uses", () => {
    expect(checkPromo(promo({ maxUses: null, usedCount: 999 }), NOW)).toBeNull();
  });
});

describe("applyPromo", () => {
  const base = { priceCents: 900, periodDays: 30 };

  it("passes the base purchase through without a promo", () => {
    expect(applyPromo(base, null)).toEqual({ amountCents: 900, periodDays: 30 });
  });

  it("EXTRA_DAYS extends the period and keeps the price", () => {
    expect(applyPromo(base, promo({ type: "EXTRA_DAYS", value: 5 }))).toEqual({
      amountCents: 900,
      periodDays: 35,
    });
  });

  it("PERCENT_OFF reduces the amount and keeps the period", () => {
    expect(applyPromo(base, promo({ type: "PERCENT_OFF", value: 10 }))).toEqual({
      amountCents: 810,
      periodDays: 30,
    });
  });

  it("PERCENT_OFF rounds half-up on odd amounts", () => {
    // 79.00 * 5% off = 75.05
    expect(applyPromo({ priceCents: 7900, periodDays: 365 }, promo({ type: "PERCENT_OFF", value: 5 }))).toEqual({
      amountCents: 7505,
      periodDays: 365,
    });
  });
});
