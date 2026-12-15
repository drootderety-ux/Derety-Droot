import { randomUUID } from "crypto";
import { PRICING } from "@/config/pricing";
import { ApiError, apiErrorResponse, readJsonBody, requireUserId } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { isMockBillingEnabled } from "@/lib/billing/config";
import { completeProPurchase } from "@/lib/billing/grant";
import { pricePurchase, resolvePromoOr400 } from "@/lib/billing/purchase-pricing";
import { mockCaptureSchema } from "@/lib/billing/validation";

/**
 * Mock billing (PAYPAL_MOCK=1): emulate a successful capture without PayPal
 * so smoke checks and tests run keyless. Disabled route answers 404, and the
 * payment is marked with provider "mock" so it is never mistaken for real
 * money.
 */
export async function POST(req: Request) {
  try {
    const { userId } = await requireUserId();
    if (!isMockBillingEnabled()) {
      throw new ApiError(404, "NOT_FOUND", "Not found.");
    }

    const input = parseBodyOr400(await readJsonBody(req), mockCaptureSchema);
    const now = new Date();
    const promo = await resolvePromoOr400(input.promoCode, now);
    const plan = PRICING[input.plan];
    const priced = pricePurchase(input.plan, promo);

    const result = await completeProPurchase({
      userId,
      plan: plan.id,
      provider: "mock",
      providerOrderId: `mock-${randomUUID()}`,
      providerEventId: null,
      amountCents: priced.amountCents,
      currency: plan.currency,
      basePeriodDays: plan.periodDays,
      promoCode: input.promoCode,
      now,
    });

    return Response.json({
      status: result.status,
      plan: plan.id,
      amountCents: result.payment.amountCents,
      periodDays: result.payment.periodDays,
      proUntil: (result.proUntil ?? result.payment.updatedAt).toISOString(),
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
