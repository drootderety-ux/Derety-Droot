import { PRICING } from "@/config/pricing";
import { ApiError, apiErrorResponse, readJsonBody, requireUserId } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { getPaypalConfig } from "@/lib/billing/config";
import { createPaypalOrder } from "@/lib/billing/paypal";
import { pricePurchase, resolvePromoOr400 } from "@/lib/billing/purchase-pricing";
import { purchaseStartSchema } from "@/lib/billing/validation";
import { randomUUID } from "crypto";

/**
 * Create a PayPal order for a plan from PRICING with an optional promo.
 * custom_id carries {userId, plan, promoCode} so the webhook can grant Pro
 * even when the browser never returns from the approval step.
 */
export async function POST(req: Request) {
  try {
    const { userId } = await requireUserId();

    const config = getPaypalConfig();
    if (!config) {
      throw new ApiError(503, "BILLING_NOT_CONFIGURED", "Online payments are not configured yet. Please try again later.");
    }

    const input = parseBodyOr400(await readJsonBody(req), purchaseStartSchema);
    const now = new Date();
    const promo = await resolvePromoOr400(input.promoCode, now);
    const plan = PRICING[input.plan];
    const priced = pricePurchase(input.plan, promo);

    const order = await createPaypalOrder(config, {
      amountCents: priced.amountCents,
      customId: JSON.stringify({ userId, plan: input.plan, promoCode: input.promoCode }),
      requestId: `${userId}-${randomUUID()}`,
    });

    return Response.json({
      orderId: order.orderId,
      plan: plan.id,
      amountCents: priced.amountCents,
      periodDays: priced.periodDays,
      currency: plan.currency,
      promoCode: input.promoCode,
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
