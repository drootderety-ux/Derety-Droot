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
      amountCents: 3000,
    });
  });

  it("maps a refund event without an amount to 0 cents (full-refund fallback)", () => {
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
      expect(mapped.amountCents).toBe(0);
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
