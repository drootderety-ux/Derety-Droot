import { PRICING } from "@/config/pricing";
import { ApiError, apiErrorResponse, readJsonBody, requireUserId } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { getPaypalConfig } from "@/lib/billing/config";
import { completeProPurchase, recordAmountMismatch } from "@/lib/billing/grant";
import { reconcilePendingRefunds } from "@/lib/billing/refund-queue";
import { capturePaypalOrder } from "@/lib/billing/paypal";
import { captureSchema, type PurchasablePlan } from "@/lib/billing/validation";
import { parseCustomId } from "@/lib/billing/webhook-event";
import { frozenPromoFromIntent, getOrderIntent, matchFrozenAmount } from "@/lib/billing/intent";

/** custom_id is attacker-independent (server-written), but validate the plan anyway. */
function isPurchasablePlan(plan: string | null): plan is PurchasablePlan {
  return plan === "PRO_MONTHLY" || plan === "PRO_ANNUAL";
}

/**
 * Server-side capture after the client approves the order. Idempotent via the
 * unique providerOrderId — a repeated capture of the same order never extends
 * proUntil twice.
 */
export async function POST(req: Request) {
  try {
    const { userId } = await requireUserId();

    const config = getPaypalConfig();
    if (!config) {
      throw new ApiError(503, "BILLING_NOT_CONFIGURED", "Online payments are not configured yet. Please try again later.");
    }

    const input = parseBodyOr400(await readJsonBody(req), captureSchema);

    // Stage 20: ownership is verified from the SERVER-side OrderIntent
    // BEFORE any PayPal call — capturePaypalOrder charges the buyer, so it
    // must never run for an order that does not belong to the caller (the
    // previous flow learned the owner from custom_id only AFTER the charge).
    // The intent is written by the order route with the same orderId the
    // client posts here.
    //
    // Legacy orders WITHOUT an intent (created before intents existed) are
    // rejected with 403 too — deliberately, rather than an audited
    // unverified-capture path. Such an order cannot be owner-verified at
    // all, and a capture without an owner check would let ANY signed-in
    // account charge the PayPal of whoever created the order id. These
    // orders are stale: every legitimate purchase goes through the order
    // flow, which always records the intent, so nothing real is lost.
    const intent = await getOrderIntent(input.orderId);
    if (!intent || intent.userId !== userId) {
      throw new ApiError(403, "ORDER_MISMATCH", "This order belongs to a different account.");
    }

    const captured = await capturePaypalOrder(config, input.orderId);
    if (captured.status !== "COMPLETED") {
      throw new ApiError(402, "PAYPAL_NOT_COMPLETED", `Payment status is ${captured.status}. No access was granted.`);
    }

    // The plan and promo come from the order's custom_id (server-written at
    // order creation); the buyer and the capturer must be the same user.
    const custom = parseCustomId(captured.customId);
    if (custom.userId !== userId) {
      throw new ApiError(403, "ORDER_MISMATCH", "This order belongs to a different account.");
    }
    if (!isPurchasablePlan(custom.plan)) {
      throw new ApiError(502, "PAYPAL_BAD_ORDER", "The payment order is missing a valid plan.");
    }

    // Owner review item 10 (stage 20): the captured amount and currency are
    // compared with the FROZEN intent terms — the intent is guaranteed to
    // exist here, it gated the capture. A mismatch records a MISMATCH
    // payment + audit row and NEVER grants Pro.
    //
    // Owner review of archive #6 (stage 21): the currency is passed through
    // VERBATIM. Substituting a missing capture currency with the expected
    // "USD" would let an unverified-currency payment match the frozen terms
    // and grant Pro. capturePaypalOrder already coerces an absent
    // amount.currency_code to "", which matchFrozenAmount rejects as a
    // mismatch — the empty string is recorded as-is in the audit row.
    const now = new Date();
    const plan = PRICING[custom.plan];
    const capturedAmount = {
      amountCents: captured.amountCents,
      currency: captured.currency,
    };
    const match = matchFrozenAmount(intent, capturedAmount);
    const frozenPromo = frozenPromoFromIntent(intent);
    const basePeriodDays = intent.basePeriodDays;
    if (!match.ok) {
      await recordAmountMismatch({
        userId,
        plan: custom.plan,
        provider: "paypal",
        providerOrderId: captured.orderId,
        providerEventId: captured.captureId || null,
        promoCode: custom.promoCode,
        amountCents: captured.amountCents,
        currency: captured.currency,
        expectedCents: match.expectedCents,
        expectedCurrency: match.expectedCurrency,
        now,
      });
      console.error(
        `paypal capture amount mismatch: order ${captured.orderId} expected ${match.expectedCents} ${match.expectedCurrency}, got ${match.actualCents} ${match.actualCurrency}`
      );
      throw new ApiError(402, "PAYMENT_AMOUNT_MISMATCH", "The paid amount does not match the plan price. No access was granted.");
    }

    const result = await completeProPurchase({
      userId,
      plan: plan.id,
      provider: "paypal",
      providerOrderId: captured.orderId,
      providerEventId: captured.captureId || null,
      amountCents: captured.amountCents,
      currency: plan.currency,
      basePeriodDays,
      promoCode: custom.promoCode,
      frozenPromo,
      now,
    });

    // Stage 15: this capture may have just created the payment row a
    // previously queued refund event was waiting for — reconcile now.
    // Never fails the capture: a reconciliation error leaves the queue
    // pending for the next pass.
    try {
      const reconciled = await reconcilePendingRefunds();
      if (reconciled.processed > 0) {
        console.log(`paypal capture: reconciled ${reconciled.processed} pending refund event(s)`);
      }
    } catch (reconcileError) {
      console.error("paypal capture: pending refund reconciliation failed", reconcileError);
    }

    return Response.json({
      status: result.status,
      plan: plan.id,
      amountCents: result.payment.amountCents,
      proUntil: result.proUntil?.toISOString() ?? null,
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
