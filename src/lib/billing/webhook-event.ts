/**
 * Pure mapping of PayPal webhook events to internal billing actions.
 * Defensively shaped: anything unexpected maps to IGNORED so the webhook
 * always answers 2xx for events it does not act on.
 */

export type MappedPaypalEvent =
  | {
      kind: "CAPTURE_COMPLETED";
      eventId: string;
      captureId: string;
      orderId: string;
      userId: string | null;
      plan: "PRO_MONTHLY" | "PRO_ANNUAL" | null;
      promoCode: string | null;
      amountCents: number;
      /** Actual currency of the captured amount, from payload amount.currency; null when the event omits it. */
      currency: string | null;
    }
  | {
      kind: "CAPTURE_REFUNDED";
      eventId: string;
      refundId: string;
      /** PayPal order id from supplementary_data.related_ids.order_id; null when the payload omits it. */
      orderId: string | null;
      /**
       * PayPal capture id from supplementary_data.related_ids.capture_id or
       * the rel:"up" capture link; null when neither is present.
       */
      captureId: string | null;
      /**
       * Refunded amount of THIS event in cents (partial refunds send their
       * delta); null when the payload carries no parseable amount — a full
       * refund is never inferred from a missing one (stage 14 fix 4).
       */
      amountCents: number | null;
    }
  | { kind: "IGNORED" };

interface UnknownRecord {
  [key: string]: unknown;
}

function asRecord(value: unknown): UnknownRecord | null {
  return typeof value === "object" && value !== null ? (value as UnknownRecord) : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function isPurchasablePlan(value: unknown): value is "PRO_MONTHLY" | "PRO_ANNUAL" {
  return value === "PRO_MONTHLY" || value === "PRO_ANNUAL";
}

/**
 * custom_id is written by our order-creation route as compact JSON
 * {"userId":"...","plan":"PRO_MONTHLY","promoCode":"X"|"null"} and echoed by
 * PayPal on capture. Returns the userId/promoCode or nulls when missing.
 */
export function parseCustomId(customId: string | null): {
  userId: string | null;
  plan: "PRO_MONTHLY" | "PRO_ANNUAL" | null;
  promoCode: string | null;
} {
  const missing = { userId: null, plan: null, promoCode: null };
  if (!customId) return missing;
  try {
    const parsed: unknown = JSON.parse(customId);
    const record = asRecord(parsed);
    if (!record) return missing;
    return {
      userId: str(record.userId),
      plan: isPurchasablePlan(record.plan) ? record.plan : null,
      promoCode: str(record.promoCode),
    };
  } catch {
    return missing;
  }
}

export function mapPaypalEvent(event: unknown): MappedPaypalEvent {
  const record = asRecord(event);
  const eventType = str(record?.event_type);
  const eventId = str(record?.id);
  const resource = asRecord(record?.resource);
  if (!resource || !eventId) return { kind: "IGNORED" };

  if (eventType === "PAYMENT.CAPTURE.COMPLETED") {
    const captureId = str(resource.id) ?? "";
    const orderId =
      str(asRecord(asRecord(resource.supplementary_data)?.related_ids)?.order_id) ?? "";
    const customId = str(resource.custom_id);
    const { userId, plan, promoCode } = parseCustomId(customId);
    const amountValue = str(asRecord(resource.amount)?.value);
    // Owner review round 4: the webhook must compare the ACTUAL currency of
    // the capture, never the expectation. PayPal's v2 Capture payload (the
    // shape of PAYMENT.CAPTURE.COMPLETED) carries amount.currency_code;
    // v1-shaped events use amount.currency — both are accepted, the actual
    // value is passed through unmapped. A missing currency stays null and
    // fails the amount check explicitly downstream.
    const amountRecord = asRecord(resource.amount);
    const amountCurrency = str(amountRecord?.currency_code) ?? str(amountRecord?.currency);
    return {
      kind: "CAPTURE_COMPLETED",
      eventId,
      captureId,
      orderId,
      userId,
      plan,
      promoCode,
      amountCents: amountValue ? Math.round(parseFloat(amountValue) * 100) : 0,
      currency: amountCurrency,
    };
  }

  if (eventType === "PAYMENT.CAPTURE.REFUNDED") {
    // Real PayPal Sandbox/production PAYMENT.CAPTURE.REFUNDED shape (v2
    // refund resource): resource.amount {value, currency_code} — the amount
    // of THIS refund operation; resource.supplementary_data.related_ids —
    // order_id (the Checkout order, our primary key) and, when PayPal
    // includes it, capture_id; resource.links[] carries rel:"up" pointing
    // at /v2/payments/captures/{capture_id} as a capture-id fallback.
    const refundAmountValue = str(asRecord(resource.amount)?.value);
    const relatedIds = asRecord(asRecord(resource.supplementary_data)?.related_ids);
    const linkedCapture = (Array.isArray(resource.links) ? resource.links : [])
      .map((link) => asRecord(link))
      .filter((link): link is UnknownRecord => link !== null)
      .find((link) => link.rel === "up" && typeof link.href === "string" && link.href.includes("/captures/"));
    const linkedCaptureId = str(linkedCapture?.href)?.split("/captures/")[1]?.split("/")[0] ?? null;
    return {
      kind: "CAPTURE_REFUNDED",
      eventId,
      refundId: str(resource.id) ?? "",
      orderId: str(relatedIds?.order_id),
      captureId: str(relatedIds?.capture_id) ?? linkedCaptureId,
      amountCents: refundAmountValue ? Math.round(parseFloat(refundAmountValue) * 100) : null,
    };
  }

  return { kind: "IGNORED" };
}
