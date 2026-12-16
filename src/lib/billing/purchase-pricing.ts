import { PRICING } from "@/config/pricing";
import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/api-error";
import { applyPromo, checkPromo, isPromoType, type AppliedPurchase, type PromoData, type PromoRejection } from "@/lib/billing/promo";
import type { PurchasablePlan } from "@/lib/billing/validation";

const PROMO_REJECTION_MESSAGES: Record<PromoRejection, string> = {
  PROMO_NOT_FOUND: "This promo code does not exist.",
  PROMO_INACTIVE: "This promo code is disabled.",
  PROMO_EXPIRED: "This promo code has expired.",
  PROMO_EXHAUSTED: "This promo code has reached its usage limit.",
};

export function promoRejectionMessage(rejection: PromoRejection): string {
  return PROMO_REJECTION_MESSAGES[rejection];
}

/** Load and validate the promo for a purchase; null when no code was given. */
export async function resolvePromoOr400(code: string | null, now: Date): Promise<PromoData | null> {
  if (!code) return null;
  const promo = await prisma.promoCode.findUnique({ where: { code } });
  const rejection = promo && isPromoType(promo.type) ? checkPromo(promo as PromoData, now) : "PROMO_NOT_FOUND";
  if (rejection) {
    throw new ApiError(400, "PROMO_INVALID", promoRejectionMessage(rejection));
  }
  return promo as PromoData;
}

/**
 * Fallback revalidation for orders WITHOUT a frozen PaymentIntent (legacy
 * orders and non-PayPal flows): the promo is read fresh and applied only if
 * still valid at grant time. Frozen orders never go through this — see
 * src/lib/billing/intent.ts.
 */
export async function revalidatePromo(code: string | null, now: Date): Promise<PromoData | null> {
  if (!code) return null;
  const found = await prisma.promoCode.findUnique({ where: { code } });
  return found && isPromoType(found.type) && !checkPromo(found as PromoData, now) ? (found as PromoData) : null;
}

/**
 * Price a purchase: amounts and periods come only from PRICING, the promo
 * only adjusts them (Change #1: prices never hardcoded elsewhere).
 */
export function pricePurchase(plan: PurchasablePlan, promo: PromoData | null): AppliedPurchase {
  const definition = PRICING[plan];
  return applyPromo({ priceCents: definition.priceCents, periodDays: definition.periodDays }, promo);
}

export type AmountMatch =
  | { ok: true }
  | { ok: false; expectedCents: number; expectedCurrency: string; actualCents: number; actualCurrency: string };

/**
 * Owner review item 10: the captured amount and currency must equal the
 * expected price (plan price minus promo). A mismatch is tampering or a
 * price/config drift — the caller must NOT grant Pro. `currency` is the
 * ACTUAL captured currency (owner review round 4); null — a malformed event
 * without amount.currency — is an explicit mismatch, never replaced by the
 * expected value.
 */
export function checkCapturedAmount(
  plan: PurchasablePlan,
  promo: PromoData | null,
  captured: { amountCents: number; currency: string | null }
): AmountMatch {
  const priced = pricePurchase(plan, promo);
  const expectedCurrency = PRICING[plan].currency;
  if (
    captured.amountCents !== priced.amountCents ||
    captured.currency === null ||
    captured.currency.toUpperCase() !== expectedCurrency
  ) {
    return {
      ok: false,
      expectedCents: priced.amountCents,
      expectedCurrency,
      actualCents: captured.amountCents,
      actualCurrency: captured.currency ?? "UNKNOWN",
    };
  }
  return { ok: true };
}
