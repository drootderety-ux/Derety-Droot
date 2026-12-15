/**
 * Promo code rules (Change #1): EXTRA_DAYS extends the granted Pro period,
 * PERCENT_OFF reduces the charged amount. Prices and base periods always
 * come from PRICING — never from the promo itself.
 */

export type PromoType = "EXTRA_DAYS" | "PERCENT_OFF";

export interface PromoData {
  code: string;
  type: PromoType;
  value: number;
  maxUses: number | null;
  usedCount: number;
  expiresAt: Date | null;
  isActive: boolean;
}

export type PromoRejection =
  | "PROMO_NOT_FOUND"
  | "PROMO_INACTIVE"
  | "PROMO_EXPIRED"
  | "PROMO_EXHAUSTED";

export function isPromoType(value: string): value is PromoType {
  return value === "EXTRA_DAYS" || value === "PERCENT_OFF";
}

/** Why the promo cannot be applied right now, or null when it is valid. */
export function checkPromo(promo: PromoData | null, now: Date): PromoRejection | null {
  if (!promo) return "PROMO_NOT_FOUND";
  if (!promo.isActive) return "PROMO_INACTIVE";
  if (promo.expiresAt && promo.expiresAt.getTime() <= now.getTime()) return "PROMO_EXPIRED";
  if (promo.maxUses !== null && promo.usedCount >= promo.maxUses) return "PROMO_EXHAUSTED";
  return null;
}

export interface PurchaseBase {
  priceCents: number;
  periodDays: number;
}

export interface AppliedPurchase {
  amountCents: number;
  periodDays: number;
}

/**
 * Price and period for a purchase with the promo applied. Invalid promos are
 * the caller's problem (check first) — this only computes numbers.
 */
export function applyPromo(base: PurchaseBase, promo: PromoData | null): AppliedPurchase {
  if (!promo) return { amountCents: base.priceCents, periodDays: base.periodDays };
  switch (promo.type) {
    case "EXTRA_DAYS":
      return { amountCents: base.priceCents, periodDays: base.periodDays + promo.value };
    case "PERCENT_OFF":
      return {
        amountCents: Math.round(base.priceCents * (1 - promo.value / 100)),
        periodDays: base.periodDays,
      };
  }
}
