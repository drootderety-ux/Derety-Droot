/**
 * Single source of truth for plan pricing, periods, and limits.
 * No plan price, period, or limit may be hardcoded anywhere else.
 * Change #1: one-time payments only — no auto-renewal.
 */

export type PlanId = "FREE" | "PRO_MONTHLY" | "PRO_ANNUAL";

export const UNLIMITED = null;

/**
 * A limit of `null` means unlimited. Field names stay the same across plans
 * so entitlement checks never branch on plan id.
 */
export interface PlanLimits {
  maxQuotesPerMonth: number | null;
  maxCatalogItems: number | null;
  maxClients: number | null;
  /**
   * QQ-009: user templates do not exist yet (deferred to QQ-010, stage 3).
   * The field stays in the entitlements shape so a later introduction is
   * additive, but nothing may ADVERTISE it — the Pricing page no longer
   * renders a templates row.
   */
  maxTemplates: number | null;
  watermark: boolean;
}

export interface PlanDefinition extends PlanLimits {
  id: PlanId;
  priceCents: number;
  currency: "USD";
  periodDays: number;
}

export const PRICING = {
  FREE: {
    id: "FREE",
    priceCents: 0,
    currency: "USD",
    periodDays: 0,
    maxQuotesPerMonth: 3,
    maxCatalogItems: 20,
    maxClients: 10,
    maxTemplates: 3,
    watermark: true,
  },
  PRO_MONTHLY: {
    id: "PRO_MONTHLY",
    priceCents: 900,
    currency: "USD",
    periodDays: 30,
    maxQuotesPerMonth: UNLIMITED,
    maxCatalogItems: UNLIMITED,
    maxClients: UNLIMITED,
    maxTemplates: UNLIMITED,
    watermark: false,
  },
  PRO_ANNUAL: {
    id: "PRO_ANNUAL",
    priceCents: 7900,
    currency: "USD",
    periodDays: 365,
    maxQuotesPerMonth: UNLIMITED,
    maxCatalogItems: UNLIMITED,
    maxClients: UNLIMITED,
    maxTemplates: UNLIMITED,
    watermark: false,
  },
} as const satisfies Record<PlanId, PlanDefinition>;

export type PlanIdForPricing = keyof typeof PRICING;

export interface Entitlements extends PlanLimits {
  /** Resolved entitlement plan: PRO while proUntil is in the future, else FREE. */
  planId: "FREE" | "PRO";
  isProActive: boolean;
}

export interface EntitlementUser {
  plan: string;
  proUntil?: Date | null;
}

/**
 * The only gate for capability checks. Pro entitlements apply while
 * plan === "PRO" and proUntil is in the future (one-time payment, no renewal);
 * otherwise the user falls back to Free limits.
 */
export function getEntitlements(user: EntitlementUser, now: Date = new Date()): Entitlements {
  const isProActive = user.plan === "PRO" && !!user.proUntil && user.proUntil.getTime() > now.getTime();
  const plan: PlanDefinition = isProActive ? PRICING.PRO_MONTHLY : PRICING.FREE;
  return {
    planId: isProActive ? "PRO" : "FREE",
    isProActive,
    maxQuotesPerMonth: plan.maxQuotesPerMonth,
    maxCatalogItems: plan.maxCatalogItems,
    maxClients: plan.maxClients,
    maxTemplates: plan.maxTemplates,
    watermark: plan.watermark,
  };
}
