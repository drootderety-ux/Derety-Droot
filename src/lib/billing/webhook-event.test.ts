import { describe, expect, it } from "vitest";
import { mapPaypalEvent, parseCustomId } from "@/lib/billing/webhook-event";

const COMPLETED_EVENT = {
  id: "WH-1",
  event_type: "PAYMENT.CAPTURE.COMPLETED",
  resource: {
    id: "CAPTURE-1",
    status: "COMPLETED",
    custom_id: JSON.stringify({ userId: "user_1", plan: "PRO_MONTHLY", promoCode: "EXTRA5" }),
    amount: { value: "9.00", currency_code: "USD" },
    supplementary_data: { related_ids: { order_id: "ORDER-1" } },
  },
};

const REFUNDED_EVENT = {
  id: "WH-2",
  event_type: "PAYMENT.CAPTURE.REFUNDED",
  resource: {
    id: "REFUND-1",
    status: "COMPLETED",
    supplementary_data: { related_ids: { order_id: "ORDER-1" } },
    amount: { value: "30.00" },
  },
};

describe("parseCustomId", () => {
  it("extracts userId, plan, and promoCode", () => {
    expect(parseCustomId('{"userId":"u1","plan":"PRO_ANNUAL","promoCode":"X"}')).toEqual({
      userId: "u1",
      plan: "PRO_ANNUAL",
      promoCode: "X",
    });
  });

  it("returns nulls for malformed payloads", () => {
    expect(parseCustomId("not json")).toEqual({ userId: null, plan: null, promoCode: null });
    expect(parseCustomId(null)).toEqual({ userId: null, plan: null, promoCode: null });
  });

  it("rejects an unknown plan value", () => {
    expect(parseCustomId('{"userId":"u1","plan":"FREE"}').plan).toBeNull();
  });
});

describe("mapPaypalEvent", () => {
  it("maps a completed capture with our custom_id", () => {
    const mapped = mapPaypalEvent(COMPLETED_EVENT);
    expect(mapped).toEqual({
      kind: "CAPTURE_COMPLETED",
      eventId: "WH-1",
      captureId: "CAPTURE-1",
      orderId: "ORDER-1",
      userId: "user_1",
      plan: "PRO_MONTHLY",
      promoCode: "EXTRA5",
      amountCents: 900,
      currency: "USD",
    });
  });

  it("extracts the actual capture currency from currency_code (v2 payload shape)", () => {
    const mapped = mapPaypalEvent(COMPLETED_EVENT);
    expect(mapped.kind).toBe("CAPTURE_COMPLETED");
    if (mapped.kind === "CAPTURE_COMPLETED") {
      // The v2 Capture schema carries the currency in amount.currency_code.
      expect(mapped.currency).toBe("USD");
    }
  });

  it("also accepts the v1-shaped amount.currency", () => {
    const v1 = {
      ...COMPLETED_EVENT,
      resource: {
        ...COMPLETED_EVENT.resource,
        amount: { value: "9.00", currency: "EUR" },
      },
    };
    const mapped = mapPaypalEvent(v1);
    expect(mapped.kind).toBe("CAPTURE_COMPLETED");
    if (mapped.kind === "CAPTURE_COMPLETED") {
      expect(mapped.currency).toBe("EUR");
    }
  });

  it("leaves the currency null when the event omits it — never substituted", () => {
    const noCurrency = {
      ...COMPLETED_EVENT,
      resource: { ...COMPLETED_EVENT.resource, amount: { value: "9.00" } },
    };
    const mapped = mapPaypalEvent(noCurrency);
    expect(mapped.kind).toBe("CAPTURE_COMPLETED");
    if (mapped.kind === "CAPTURE_COMPLETED") {
      expect(mapped.currency).toBeNull();
    }
  });

  it("maps a refund event", () => {
    expect(mapPaypalEvent(REFUNDED_EVENT)).toEqual({
      kind: "CAPTURE_REFUNDED",
      eventId: "WH-2",
      refundId: "REFUND-1",
      orderId: "ORDER-1",
      captureId: null,
      amountCents: 3000,
    });
  });

  it("extracts the capture id from supplementary_data when present", () => {
    const withCapture = {
      ...REFUNDED_EVENT,
      resource: {
        ...REFUNDED_EVENT.resource,
        supplementary_data: { related_ids: { order_id: "ORDER-1", capture_id: "CAPTURE-9" } },
      },
    };
    const mapped = mapPaypalEvent(withCapture);
    expect(mapped.kind).toBe("CAPTURE_REFUNDED");
    if (mapped.kind === "CAPTURE_REFUNDED") {
      expect(mapped.captureId).toBe("CAPTURE-9");
    }
  });

  it("falls back to the rel-up capture link for the capture id", () => {
    const withUpLink = {
      ...REFUNDED_EVENT,
      resource: {
        ...REFUNDED_EVENT.resource,
        links: [{ href: "https://api-m.sandbox.paypal.com/v2/payments/captures/CAPTURE-7", rel: "up", method: "GET" }],
      },
    };
    const mapped = mapPaypalEvent(withUpLink);
    expect(mapped.kind).toBe("CAPTURE_REFUNDED");
    if (mapped.kind === "CAPTURE_REFUNDED") {
      expect(mapped.captureId).toBe("CAPTURE-7");
    }
  });

  it("maps a real Sandbox-shaped refund (amount + related_ids.order_id) to cents", () => {
    // Shape verified against PayPal developer docs (stage 14): a real
    // PAYMENT.CAPTURE.REFUNDED resource carries amount.value and
    // supplementary_data.related_ids.order_id.
    const sandboxShaped = {
      id: "WH-SB-1",
      event_type: "PAYMENT.CAPTURE.REFUNDED",
      resource: {
        id: "4R9810M554X",
        status: "COMPLETED",
        amount: { value: "0.01", currency_code: "USD" },
        supplementary_data: { related_ids: { order_id: "5O190127TN364715T", capture_id: "8SS60826HT082593F" } },
        seller_payable_breakdown: { gross_amount: { value: "0.01", currency_code: "USD" } },
        links: [
          { href: "https://api-m.sandbox.paypal.com/v2/payments/refunds/4R9810M554X", rel: "self", method: "GET" },
          { href: "https://api-m.sandbox.paypal.com/v2/payments/captures/8SS60826HT082593F", rel: "up", method: "GET" },
        ],
      },
    };
    expect(mapPaypalEvent(sandboxShaped)).toEqual({
      kind: "CAPTURE_REFUNDED",
      eventId: "WH-SB-1",
      refundId: "4R9810M554X",
      orderId: "5O190127TN364715T",
      captureId: "8SS60826HT082593F",
      amountCents: 1,
    });
  });

  it("maps a refund event without an amount to a null amount — never a full-refund guess (stage 14 fix 4)", () => {
    const noAmount = {
      id: "WH-2B",
      event_type: "PAYMENT.CAPTURE.REFUNDED",
      resource: {
        id: "REFUND-2",
        supplementary_data: { related_ids: { order_id: "ORDER-1" } },
      },
    };
    const mapped = mapPaypalEvent(noAmount);
    expect(mapped.kind).toBe("CAPTURE_REFUNDED");
    if (mapped.kind === "CAPTURE_REFUNDED") {
      expect(mapped.amountCents).toBeNull();
    }
  });

  it("ignores unrelated event types", () => {
    expect(mapPaypalEvent({ id: "WH-3", event_type: "CHECKOUT.ORDER.APPROVED", resource: { id: "x" } })).toEqual({
      kind: "IGNORED",
    });
  });

  it("ignores structurally broken events", () => {
    expect(mapPaypalEvent(null)).toEqual({ kind: "IGNORED" });
    expect(mapPaypalEvent({ event_type: "PAYMENT.CAPTURE.COMPLETED" })).toEqual({ kind: "IGNORED" });
  });

  it("parses amounts with decimals into cents", () => {
    const event = {
      ...COMPLETED_EVENT,
      resource: { ...COMPLETED_EVENT.resource, amount: { value: "79.00" } },
    };
    const mapped = mapPaypalEvent(event);
    expect(mapped.kind === "CAPTURE_COMPLETED" && mapped.amountCents).toBe(7900);
  });
});
