import { PRICING } from "@/config/pricing";
import { ApiError, apiErrorResponse, readJsonBody, requireUserId } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { getPaypalConfig } from "@/lib/billing/config";
import { completeProPurchase, recordAmountMismatch } from "@/lib/billing/grant";
import { capturePaypalOrder } from "@/lib/billing/paypal";
import { captureSchema, type PurchasablePlan } from "@/lib/billing/validation";
import { parseCustomId } from "@/lib/billing/webhook-event";
import { checkCapturedAmount } from "@/lib/billing/purchase-pricing";
import { prisma } from "@/lib/prisma";
import { checkPromo, isPromoType, type PromoData } from "@/lib/billing/promo";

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
    // expected price (plan price minus promo). A mismatch records a MISMATCH
    // payment + audit row and NEVER grants Pro.
    const now = new Date();
    const plan = PRICING[custom.plan];

    let promo: PromoData | null = null;
    if (custom.promoCode) {
      const found = await prisma.promoCode.findUnique({ where: { code: custom.promoCode } });
      promo = found && isPromoType(found.type) && !checkPromo(found as PromoData, now) ? (found as PromoData) : null;
    }
    const match = checkCapturedAmount(custom.plan, promo, {
      amountCents: captured.amountCents,
      currency: captured.currency || "USD",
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
      basePeriodDays: plan.periodDays,
      promoCode: custom.promoCode,
      now,
    });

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
