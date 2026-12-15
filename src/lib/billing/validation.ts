import { z } from "zod";
import { optionalText } from "@/lib/validation";

/** Purchasable plan ids — always priced through PRICING, never inline. */
export const purchasablePlanSchema = z.enum(["PRO_MONTHLY", "PRO_ANNUAL"]);
export type PurchasablePlan = z.infer<typeof purchasablePlanSchema>;

export const promoCodeInput = z
  .string()
  .trim()
  .min(2, "Promo code is too short")
  .max(40, "Promo code is too long")
  .regex(/^[A-Za-z0-9_-]+$/, "Promo code may contain letters, digits, - and _ only")
  .transform((value) => value.toUpperCase());

export const purchaseStartSchema = z.object({
  plan: purchasablePlanSchema,
  promoCode: promoCodeInput.nullish().transform((value) => value || null),
});
export type PurchaseStartInput = z.infer<typeof purchaseStartSchema>;

export const captureSchema = z.object({
  orderId: z.string().trim().min(4).max(64),
});

export const mockCaptureSchema = purchaseStartSchema;

export const grantProSchema = z.object({
  plan: purchasablePlanSchema,
  comment: optionalText(500),
});

export const setActiveSchema = z.object({
  isActive: z.boolean(),
});

const promoCodeFields = {
  code: promoCodeInput,
  type: z.enum(["EXTRA_DAYS", "PERCENT_OFF"]),
  value: z
    .number({ invalid_type_error: "Value must be a number" })
    .int("Value must be a whole number")
    .min(1, "Value must be at least 1")
    .max(366, "Value is too large"),
  maxUses: z
    .number({ invalid_type_error: "Max uses must be a number" })
    .int("Max uses must be a whole number")
    .min(1, "Max uses must be at least 1")
    .max(1_000_000, "Max uses is too large")
    .nullish()
    .transform((value) => value ?? null),
  expiresAt: z
    .string()
    .datetime({ offset: true, message: "expiresAt must be an ISO datetime" })
    .nullish()
    .transform((value) => value ?? null),
  isActive: z.boolean().default(true),
};

function rejectOverLimitPercent(ctx: z.RefinementCtx, data: { type?: string; value?: number }) {
  if (data.type === "PERCENT_OFF" && (data.value ?? 0) > 90) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Percent discount cannot exceed 90%" });
  }
}

/** Promo CRUD payload (admin). Value units depend on type: days or percent. */
export const promoCodeUpsertSchema = z
  .object(promoCodeFields)
  .strict()
  .superRefine((data, ctx) => rejectOverLimitPercent(ctx, data));
export type PromoCodeUpsertInput = z.infer<typeof promoCodeUpsertSchema>;

export const promoCodeUpdateSchema = z
  .object(promoCodeFields)
  .partial()
  .superRefine((data, ctx) => rejectOverLimitPercent(ctx, data));
export type PromoCodeUpdateInput = z.infer<typeof promoCodeUpdateSchema>;
