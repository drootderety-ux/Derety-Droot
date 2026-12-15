import { PRICING } from "@/config/pricing";
import { ApiError, apiErrorResponse, readJsonBody, requireUserId } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { getPaypalConfig } from "@/lib/billing/config";
import { completeProPurchase } from "@/lib/billing/grant";
import { capturePaypalOrder } from "@/lib/billing/paypal";
import { captureSchema, type PurchasablePlan } from "@/lib/billing/validation";
import { parseCustomId } from "@/lib/billing/webhook-event";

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

    // Promo days are granted inside the transaction when the code is still
    // valid; here the caller only passes the base period.
    const now = new Date();
    const plan = PRICING[custom.plan];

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
