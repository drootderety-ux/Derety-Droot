import { prisma } from "@/lib/prisma";
import type { AmountMatch } from "@/lib/billing/purchase-pricing";
import type { FrozenPromo } from "@/lib/billing/grant";

/**
 * PaymentIntent — the frozen price/promo terms of a PayPal order (owner
 * review round 3). The promo is validated exactly ONCE, at order creation;
 * capture and the webhook compare the captured amount/currency against the
 * frozen expectation, so a code that expires or exhausts BETWEEN order
 * creation and payment can never leave the buyer in the PAYMENT_AMOUNT_
 * MISMATCH trap (money captured, Pro withheld).
 *
 * Orders without an intent (created before this change, or grants that do
 * not go through the PayPal order flow) keep the old behavior: the promo is
 * revalidated at grant time and an amount computed from the lapsed code
 * mismatches exactly as before. That fallback is deliberate and documented.
 */

export interface OrderIntentInput {
  provider: string;
  providerOrderId: string;
  userId: string;
  plan: string;
  promoCode: string | null;
  expectedAmountCents: number;
  expectedCurrency: string;
  basePeriodDays: number;
  promoExtraDays: number;
}

/** Upsert is retry-safe: re-saving an intent for the same order is a no-op. */
export async function saveOrderIntent(input: OrderIntentInput): Promise<void> {
  const data = {
    userId: input.userId,
    provider: input.provider,
    plan: input.plan,
    promoCode: input.promoCode,
    expectedAmountCents: input.expectedAmountCents,
    expectedCurrency: input.expectedCurrency,
    basePeriodDays: input.basePeriodDays,
    promoExtraDays: input.promoExtraDays,
  };
  await prisma.paymentIntent.upsert({
    where: { providerOrderId: input.providerOrderId },
    create: { providerOrderId: input.providerOrderId, ...data },
    update: data,
  });
}

export interface FrozenOrderIntent {
  userId: string;
  plan: string;
  promoCode: string | null;
  expectedAmountCents: number;
  expectedCurrency: string;
  basePeriodDays: number;
  promoExtraDays: number;
}

export async function getOrderIntent(providerOrderId: string): Promise<FrozenOrderIntent | null> {
  return prisma.paymentIntent.findUnique({
    where: { providerOrderId },
    select: {
      userId: true,
      plan: true,
      promoCode: true,
      expectedAmountCents: true,
      expectedCurrency: true,
      basePeriodDays: true,
      promoExtraDays: true,
    },
  });
}

/**
 * Compare the captured amount/currency with the FROZEN expectation from
 * order creation — never with a recomputed price (the promo may have lapsed
 * since; the agreed terms do not change). Same mismatch shape as
 * checkCapturedAmount so the caller can record it identically.
 *
 * `currency` is the ACTUAL currency of the capture (owner review round 4 —
 * the webhook previously compared the expected currency with itself). A null
 * currency — a malformed event that omits amount.currency — is an explicit
 * mismatch, never silently substituted with the expected value.
 */
export function matchFrozenAmount(
  intent: Pick<FrozenOrderIntent, "expectedAmountCents" | "expectedCurrency">,
  captured: { amountCents: number; currency: string | null }
): AmountMatch {
  const expectedCurrency = intent.expectedCurrency;
  if (
    captured.amountCents !== intent.expectedAmountCents ||
    captured.currency === null ||
    captured.currency.toUpperCase() !== expectedCurrency
  ) {
    return {
      ok: false,
      expectedCents: intent.expectedAmountCents,
      expectedCurrency,
      actualCents: captured.amountCents,
      actualCurrency: captured.currency ?? "UNKNOWN",
    };
  }
  return { ok: true };
}

/** Frozen promo terms for a grant, or null when the order had no promo. */
export function frozenPromoFromIntent(intent: FrozenOrderIntent): FrozenPromo | null {
  return intent.promoCode ? { code: intent.promoCode, extraDays: intent.promoExtraDays } : null;
}
