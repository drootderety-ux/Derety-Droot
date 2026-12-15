import { describe, expect, it } from "vitest";
import { getEntitlements, PRICING } from "@/config/pricing";

const HOUR = 60 * 60 * 1000;

describe("getEntitlements", () => {
  it("returns Free limits for a FREE user", () => {
    const entitlements = getEntitlements({ plan: "FREE", proUntil: null });
    expect(entitlements.planId).toBe("FREE");
    expect(entitlements.isProActive).toBe(false);
    expect(entitlements.maxQuotesPerMonth).toBe(3);
    expect(entitlements.maxCatalogItems).toBe(20);
    expect(entitlements.maxClients).toBe(10);
    expect(entitlements.maxTemplates).toBe(3);
    expect(entitlements.watermark).toBe(true);
    expect(entitlements.viewNotifications).toBe(false);
  });

  it("grants Pro limits before proUntil", () => {
    const now = new Date();
    const entitlements = getEntitlements(
      { plan: "PRO", proUntil: new Date(now.getTime() + 30 * 24 * HOUR) },
      now
    );
    expect(entitlements.planId).toBe("PRO");
    expect(entitlements.isProActive).toBe(true);
    expect(entitlements.maxQuotesPerMonth).toBeNull();
    expect(entitlements.maxCatalogItems).toBeNull();
    expect(entitlements.maxClients).toBeNull();
    expect(entitlements.maxTemplates).toBeNull();
    expect(entitlements.watermark).toBe(false);
    expect(entitlements.viewNotifications).toBe(true);
  });

  it("falls back to Free limits after proUntil has passed", () => {
    const now = new Date();
    const entitlements = getEntitlements(
      { plan: "PRO", proUntil: new Date(now.getTime() - HOUR) },
      now
    );
    expect(entitlements.planId).toBe("FREE");
    expect(entitlements.isProActive).toBe(false);
    expect(entitlements.maxQuotesPerMonth).toBe(PRICING.FREE.maxQuotesPerMonth);
    expect(entitlements.watermark).toBe(true);
  });
});
