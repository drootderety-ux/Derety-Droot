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
import type { FrozenPromo } from "@/lib/billing/grant";
import type { PromoData } from "@/lib/billing/promo";
import type { AmountMatch } from "@/lib/billing/purchase-pricing";
import { checkCapturedAmount, revalidatePromo } from "@/lib/billing/purchase-pricing";

/**
 * Owner review round 3 (price freeze): validate the captured amount against
 * the order's FROZEN expectation when a PaymentIntent exists (the promo was
 * validated once at order creation and never re-checked). Orders without an
 * intent — legacy rows created before this change, or grants that bypass the
 * PayPal order flow — fall back to revalidating the promo from the DB and
 * recomputing the expected price (same PAYMENT_AMOUNT_MISMATCH as before).
 * This fallback is deliberate: such orders have no frozen terms to honor.
 */
async function resolveAmountMatch(options: {
  providerOrderId: string;
  userId: string;
  plan: "PRO_MONTHLY" | "PRO_ANNUAL";
  promoCode: string | null;
  captured: { amountCents: number; currency: string };
  now: Date;
}): Promise<{ match: AmountMatch; frozenPromo: FrozenPromo | null; basePeriodDays: number }> {
  const plan = PRICING[options.plan];
  const intent = await getOrderIntent(options.providerOrderId);
  if (intent) {
    // Belt-and-suspenders: the intent and custom_id must agree on the owner.
    if (intent.userId !== options.userId) {
      throw new ApiError(403, "ORDER_MISMATCH", "This order belongs to a different account.");
    }
    return {
      match: matchFrozenAmount(intent, options.captured),
      frozenPromo: frozenPromoFromIntent(intent),
      basePeriodDays: intent.basePeriodDays,
    };
  }
  const promo: PromoData | null = await revalidatePromo(options.promoCode, options.now);
  return {
    match: checkCapturedAmount(options.plan, promo, options.captured),
    frozenPromo: null,
    basePeriodDays: plan.periodDays,
  };
}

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

    // Owner review item 10: the captured amount and currency must match the
    // expected price — from the FROZEN intent when one exists (promo validated
    // once at creation), or recomputed from a revalidated promo otherwise.
    // A mismatch records a MISMATCH payment + audit row and NEVER grants Pro.
    const now = new Date();
    const plan = PRICING[custom.plan];
    const capturedAmount = {
      amountCents: captured.amountCents,
      currency: captured.currency || "USD",
    };
    const { match, frozenPromo, basePeriodDays } = await resolveAmountMatch({
      providerOrderId: captured.orderId,
      userId,
      plan: custom.plan,
      promoCode: custom.promoCode,
      captured: capturedAmount,
      now,
    });
    if (!match.ok) {
      await recordAmountMismatch({
        userId,
        plan: custom.plan,
        provider: "paypal",
        providerOrderId: captured.orderId,
        providerEventId: captured.captureId || null,
        promoCode: custom.promoCode,
        amountCents: captured.amountCents,
        currency: captured.currency || "USD",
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
