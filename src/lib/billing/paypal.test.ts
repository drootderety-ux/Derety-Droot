/**
 * Stage 21 — capturePaypalOrder must surface the capture currency verbatim.
 *
 * When PayPal's capture response omits amount.currency_code (or sends an
 * empty one), the parsed currency is "" — the caller (capture route) then
 * treats it as a frozen-terms mismatch and never grants Pro. These tests pin
 * the lib-side contract: an absent or empty currency_code never surfaces as
 * some other currency (there is no "|| \"USD\"" fallback here).
 *
 * Pure unit tests — capturePaypalOrder has no Next.js imports, fetch is
 * stubbed (token call first, capture call second).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { capturePaypalOrder } from "@/lib/billing/paypal";
import type { PaypalConfig } from "@/lib/billing/config";

const config: PaypalConfig = {
  clientId: "test-client",
  clientSecret: "test-secret",
  webhookId: "test-webhook-id",
  apiBase: "https://api-m.sandbox.paypal.com",
};

function stubPaypalFetch(captureBody: unknown): void {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "AT" }), { status: 200 }))
    .mockResolvedValueOnce(new Response(JSON.stringify(captureBody), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function captureBodyWith(amount: unknown): unknown {
  return {
    id: "ORD-STAGE21",
    status: "COMPLETED",
    purchase_units: [
      {
        payments: {
          captures: [
            {
              id: "CAP-STAGE21",
              status: "COMPLETED",
              amount,
              custom_id: JSON.stringify({ userId: "u1", plan: "PRO_MONTHLY", promoCode: null }),
            },
          ],
        },
      },
    ],
  };
}

describe("capturePaypalOrder — currency is never substituted (stage 21)", () => {
  it("returns an empty currency when amount.currency_code is absent", async () => {
    stubPaypalFetch(captureBodyWith({ value: "9.00" }));
    const captured = await capturePaypalOrder(config, "ORD-STAGE21");
    expect(captured.status).toBe("COMPLETED");
    expect(captured.amountCents).toBe(900);
    expect(captured.currency).toBe("");
  });

  it("returns an empty currency when amount.currency_code is an empty string", async () => {
    stubPaypalFetch(captureBodyWith({ value: "9.00", currency_code: "" }));
    const captured = await capturePaypalOrder(config, "ORD-STAGE21");
    expect(captured.currency).toBe("");
  });

  it("passes a real ISO code through untouched (sanity)", async () => {
    stubPaypalFetch(captureBodyWith({ value: "9.00", currency_code: "USD" }));
    const captured = await capturePaypalOrder(config, "ORD-STAGE21");
    expect(captured.currency).toBe("USD");
    expect(captured.amountCents).toBe(900);
  });
});
