import { prisma } from "@/lib/prisma";
import { PRICING } from "@/config/pricing";
import { ApiError, apiErrorResponse } from "@/lib/api";
import { getPaypalConfig } from "@/lib/billing/config";
import {
  completeProPurchase,
  processRefundEvent,
  recordAmountMismatch,
  recordRefundUnprocessable,
  resolveRefundOrderIdByCaptureId,
} from "@/lib/billing/grant";
import { verifyWebhookSignature, type PaypalRequestHeaders } from "@/lib/billing/paypal";
import { mapPaypalEvent } from "@/lib/billing/webhook-event";
import { frozenPromoFromIntent, getOrderIntent, matchFrozenAmount } from "@/lib/billing/intent";
import type { FrozenPromo } from "@/lib/billing/grant";
import type { PromoData } from "@/lib/billing/promo";
import type { AmountMatch } from "@/lib/billing/purchase-pricing";
import { checkCapturedAmount, revalidatePromo } from "@/lib/billing/purchase-pricing";

/**
 * Owner review round 3 (price freeze): same resolution as the capture route
 * — frozen intent first, legacy revalidation fallback without one.
 */
async function resolveWebhookAmountMatch(options: {
  orderId: string;
  plan: "PRO_MONTHLY" | "PRO_ANNUAL";
  promoCode: string | null;
  amountCents: number;
  /** Actual currency from the PayPal event payload; null when the event omits it. */
  currency: string | null;
  now: Date;
}): Promise<{ match: AmountMatch; frozenPromo: FrozenPromo | null; basePeriodDays: number }> {
  const plan = PRICING[options.plan];
  const intent = await getOrderIntent(options.orderId);
  if (intent) {
    return {
      // The ACTUAL event currency goes into the comparison (owner review
      // round 4 — the expected value must never stand in for the captured
      // one). A null currency is an explicit mismatch inside matchFrozenAmount.
      match: matchFrozenAmount(intent, { amountCents: options.amountCents, currency: options.currency }),
      frozenPromo: frozenPromoFromIntent(intent),
      basePeriodDays: intent.basePeriodDays,
    };
  }
  const promo: PromoData | null = await revalidatePromo(options.promoCode, options.now);
  return {
    // Same rule on the legacy path: the event's actual currency, mismatching
    // explicitly when the event omits it.
    match: checkCapturedAmount(options.plan, promo, { amountCents: options.amountCents, currency: options.currency }),
    frozenPromo: null,
    basePeriodDays: plan.periodDays,
  };
}

/**
 * PayPal webhook — the source of truth for granting Pro: it works even when
 * the browser never returns from the approval step. Signature is verified
 * against PayPal before any DB write; processing is idempotent by
 * providerEventId / providerOrderId.
 */
export async function POST(req: Request) {
  try {
    const config = getPaypalConfig();
    if (!config || !config.webhookId) {
      throw new ApiError(503, "BILLING_NOT_CONFIGURED", "Online payments are not configured yet.");
    }

    const rawBody = await req.text();
    const headers: PaypalRequestHeaders = {
      "paypal-auth-algo": req.headers.get("paypal-auth-algo"),
      "paypal-cert-url": req.headers.get("paypal-cert-url"),
      "paypal-transmission-id": req.headers.get("paypal-transmission-id"),
      "paypal-transmission-sig": req.headers.get("paypal-transmission-sig"),
      "paypal-transmission-time": req.headers.get("paypal-transmission-time"),
    };

    const verified = await verifyWebhookSignature(config, headers, rawBody);
    if (!verified) {
      // Unverifiable events are dropped silently-but-loudly: 400 tells PayPal
      // the delivery failed without revealing why to a forger.
      throw new ApiError(400, "WEBHOOK_VERIFICATION_FAILED", "Webhook signature verification failed.");
    }

    const mapped = mapPaypalEvent(JSON.parse(rawBody));
    if (mapped.kind === "IGNORED") {
      return Response.json({ received: true, handled: false });
    }

    if (mapped.kind === "CAPTURE_COMPLETED") {
      if (!mapped.userId || !mapped.orderId || !mapped.plan) {
        // Not an order we created → nothing to grant. 200 so PayPal stops retrying.
        console.error("paypal webhook: completed capture without our custom_id/orderId", mapped.eventId);
        return Response.json({ received: true, handled: false });
      }
      const user = await prisma.user.findUnique({ where: { id: mapped.userId }, select: { id: true } });
      if (!user) {
        console.error("paypal webhook: unknown user in custom_id", mapped.eventId);
        return Response.json({ received: true, handled: false });
      }
      // The plan was recorded in custom_id at order creation. The amount is
      // checked against the FROZEN intent when one exists (owner review
      // round 3: promo validated once at creation) — or, for legacy orders
      // without an intent, recomputed from a revalidated promo as before.
      const now = new Date();
      const plan = PRICING[mapped.plan];
      const { match, frozenPromo, basePeriodDays } = await resolveWebhookAmountMatch({
        orderId: mapped.orderId,
        plan: mapped.plan,
        promoCode: mapped.promoCode,
        amountCents: mapped.amountCents,
        currency: mapped.currency,
        now,
      });
      if (!match.ok) {
        await recordAmountMismatch({
          userId: mapped.userId,
          plan: mapped.plan,
          provider: "paypal",
          providerOrderId: mapped.orderId,
          providerEventId: mapped.eventId,
          promoCode: mapped.promoCode,
          amountCents: mapped.amountCents,
          // What the event actually carried (or the absence of it — the
          // expected currency is never written in its place).
          currency: mapped.currency ?? "UNKNOWN",
          expectedCents: match.expectedCents,
          expectedCurrency: match.expectedCurrency,
          now,
        });
        console.error(
          `paypal webhook amount mismatch: order ${mapped.orderId} expected ${match.expectedCents} ${match.expectedCurrency}, got ${match.actualCents} ${match.actualCurrency}`
        );
        return Response.json({ received: true, handled: false });
      }

      await completeProPurchase({
        userId: mapped.userId,
        plan: plan.id,
        provider: "paypal",
        providerOrderId: mapped.orderId,
        providerEventId: mapped.eventId,
        amountCents: mapped.amountCents,
        currency: plan.currency,
        basePeriodDays,
        promoCode: mapped.promoCode,
        frozenPromo,
        now,
      });
      return Response.json({ received: true, handled: true });
    }

    // CAPTURE_REFUNDED — the event's own amount drives the partial refund
    // math (owner-confirmed: cumulative totals, delta subtraction).
    // Stage 14 fix 4: an unprocessable payload is recorded and answered
    // 2xx (handled: false) — never a full-refund guess, never a silent
    // drop with nothing written anywhere.
    if (mapped.amountCents === null) {
      // Real Sandbox REFUNDED payloads always carry resource.amount.value;
      // a payload without one cannot be measured, so access is untouched
      // and the anomaly lands in the audit log for a human.
      console.error(`paypal webhook: refund without a parseable amount`, mapped.eventId);
      await recordRefundUnprocessable({
        eventId: mapped.eventId,
        refundId: mapped.refundId,
        orderId: mapped.orderId,
        captureId: mapped.captureId,
        reason: "missing amount",
      });
      return Response.json({ received: true, handled: false });
    }

    let providerOrderId = mapped.orderId;
    if (!providerOrderId && mapped.captureId) {
      // Fallback: the payload omitted supplementary_data.related_ids.order_id
      // but carries a capture id — resolve the payment by the capture id the
      // capture route stored in providerEventId.
      providerOrderId = await resolveRefundOrderIdByCaptureId(mapped.captureId);
    }
    if (!providerOrderId) {
      console.error(`paypal webhook: refund without order id`, mapped.eventId);
      await recordRefundUnprocessable({
        eventId: mapped.eventId,
        refundId: mapped.refundId,
        orderId: mapped.orderId,
        captureId: mapped.captureId,
        reason: "missing order id",
      });
      return Response.json({ received: true, handled: false });
    }

    await processRefundEvent({
      providerOrderId,
      providerEventId: mapped.eventId,
      amountCents: mapped.amountCents,
      now: new Date(),
    });
    // NOT_REFUNDABLE (a refund event against a manual grant) is mapped like
    // ALREADY_PROCESSED: answer 2xx/handled so PayPal stops retrying — the
    // anomaly is already recorded in payment.meta/audit by the processor.
    return Response.json({ received: true, handled: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
