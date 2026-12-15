import { prisma } from "@/lib/prisma";
import { PRICING } from "@/config/pricing";
import { ApiError, apiErrorResponse } from "@/lib/api";
import { getPaypalConfig } from "@/lib/billing/config";
import { completeProPurchase, processRefundEvent, recordAmountMismatch } from "@/lib/billing/grant";
import { verifyWebhookSignature, type PaypalRequestHeaders } from "@/lib/billing/paypal";
import { mapPaypalEvent } from "@/lib/billing/webhook-event";
import { checkCapturedAmount } from "@/lib/billing/purchase-pricing";
import { checkPromo, isPromoType, type PromoData } from "@/lib/billing/promo";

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
      // The plan was recorded in custom_id at order creation; promo days are
      // granted inside the transaction when the code is still valid.
      const now = new Date();
      const plan = PRICING[mapped.plan];

      // Owner review item 10: the webhook is the source of truth, so the
      // same amount/currency check applies before granting.
      let promo: PromoData | null = null;
      if (mapped.promoCode) {
        const found = await prisma.promoCode.findUnique({ where: { code: mapped.promoCode } });
        promo = found && isPromoType(found.type) && !checkPromo(found as PromoData, now) ? (found as PromoData) : null;
      }
      const match = checkCapturedAmount(mapped.plan, promo, {
        amountCents: mapped.amountCents,
        currency: "USD",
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
          currency: "USD",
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
        basePeriodDays: plan.periodDays,
        promoCode: mapped.promoCode,
        now,
      });
      return Response.json({ received: true, handled: true });
    }

    // CAPTURE_REFUNDED
    if (!mapped.orderId) {
      console.error("paypal webhook: refund without order id", mapped.eventId);
      return Response.json({ received: true, handled: false });
    }
    await processRefundEvent({
      providerOrderId: mapped.orderId,
      providerEventId: mapped.eventId,
      now: new Date(),
    });
    return Response.json({ received: true, handled: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
