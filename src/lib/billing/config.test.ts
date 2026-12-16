import { afterEach, describe, expect, it, vi } from "vitest";
import { isMockBillingEnabled } from "@/lib/billing/config";

describe("isMockBillingEnabled", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("stays enabled with PAYPAL_MOCK=1 outside production", () => {
    vi.stubEnv("PAYPAL_MOCK", "1");
    vi.stubEnv("NODE_ENV", "development");
    expect(isMockBillingEnabled()).toBe(true);
    vi.stubEnv("NODE_ENV", "test");
    expect(isMockBillingEnabled()).toBe(true);
  });

  it("stays disabled without PAYPAL_MOCK", () => {
    vi.stubEnv("PAYPAL_MOCK", "");
    expect(isMockBillingEnabled()).toBe(false);
  });

  it("is ALWAYS disabled in production, even with PAYPAL_MOCK=1", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PAYPAL_MOCK", "1");
    expect(isMockBillingEnabled()).toBe(false);
  });
});
