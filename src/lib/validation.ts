import { z } from "zod";
import { MAX_STORED_CENTS, RATE_SCALE } from "@/lib/quote-calc";

export const passwordSchema = z.string().min(8, "Password must be at least 8 characters");

export const taxModeSchema = z.enum(["NONE", "EXCLUSIVE", "INCLUSIVE"]);
export const discountTypeSchema = z.enum(["NONE", "PERCENT", "FIXED"]);

/**
 * Float-safe decimal cap for percent inputs: percent values carry at most
 * 4 decimal places (8.875% US tax). Mirrors parsePercent in quote-form.ts.
 */
const percentScaleSafe = (value: number): boolean =>
  Number.isFinite(value) && Math.abs(Math.round(value * RATE_SCALE) - value * RATE_SCALE) < 1e-6;

export const registerSchema = z.object({
  email: z.string().email("Enter a valid email address"),
  password: passwordSchema,
  locale: z.enum(["en", "ru"]).default("en"),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(1, "Reset token is required"),
  password: passwordSchema,
});

export const forgotPasswordSchema = z.object({
  email: z.string().email("Enter a valid email address"),
});

export const localeSchema = z.object({
  locale: z.enum(["en", "ru"], {
    errorMap: () => ({ message: "Locale must be \"en\" or \"ru\"" }),
  }),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: passwordSchema,
});

export type LocaleInput = z.infer<typeof localeSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export type RegisterInput = z.infer<typeof registerSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

/** Optional string field: absent -> null on create, "" -> null, undefined leaves it untouched (PATCH). */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Must be at most ${max} characters`)
    .nullish()
    .transform((value) => (value === "" || value === undefined ? null : value));

export const clientCreateSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200, "Name must be at most 200 characters"),
  contactPerson: optionalText(200),
  email: z
    .union([z.string().trim().email("Enter a valid email address"), z.literal(""), z.null()])
    .transform((value) => (value === "" ? null : value))
    .nullish()
    .transform((value) => value ?? null),
  phone: optionalText(50),
  address: optionalText(500),
  taxId: optionalText(100),
  notes: optionalText(3000),
});

export const clientUpdateSchema = clientCreateSchema.partial();

export type ClientCreateInput = z.infer<typeof clientCreateSchema>;
export type ClientUpdateInput = z.infer<typeof clientUpdateSchema>;

// ---------------------------------------------------------------------------
// Catalog items
// ---------------------------------------------------------------------------

/** Dollar input (e.g. "12.50") converted to minor units (cents). */
export const dollarToMinorUnits = z
  .number({ invalid_type_error: "Price must be a number" })
  .nonnegative("Price must not be negative")
  .refine((value) => Number.isFinite(value) && Math.round(value * 100) < Number.MAX_SAFE_INTEGER, {
    message: "Price is too large",
  })
  .transform((value) => Math.round(value * 100));

export const catalogItemCreateSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200, "Name must be at most 200 characters"),
  description: optionalText(500),
  unit: optionalText(50),
  unitPrice: dollarToMinorUnits,
  taxRate: z
    .number({ invalid_type_error: "Tax rate must be a number" })
    .min(0, "Tax rate must be between 0 and 100")
    .max(100, "Tax rate must be between 0 and 100")
    .refine(percentScaleSafe, "Tax rate supports up to 4 decimal places")
    .nullish()
    .transform((value) => value ?? null),
  category: optionalText(100),
});

export const catalogItemUpdateSchema = catalogItemCreateSchema.partial().extend({
  isArchived: z.boolean().optional(),
});

export type CatalogItemCreateInput = z.infer<typeof catalogItemCreateSchema>;
export type CatalogItemUpdateInput = z.infer<typeof catalogItemUpdateSchema>;

// ---------------------------------------------------------------------------
// Company profile (Stage 1 fix: licenseNumber)
// ---------------------------------------------------------------------------

export const companyProfileUpdateSchema = z.object({
  companyName: z.string().trim().min(1, "Company name is required").max(200),
  legalName: optionalText(200),
  taxId: optionalText(100),
  licenseNumber: optionalText(100),
  regNumber: optionalText(100),
  address: optionalText(500),
  phone: optionalText(50),
  email: z
    .union([z.string().trim().email("Enter a valid email address"), z.literal(""), z.null()])
    .transform((value) => (value === "" ? null : value))
    .nullish()
    .transform((value) => value ?? null),
  website: z
    .union([z.string().trim().url("Enter a valid URL"), z.literal(""), z.null()])
    .transform((value) => (value === "" ? null : value))
    .nullish()
    .transform((value) => value ?? null),
  // Banking details (ТЗ 3.2) — optional free text up to 200 chars.
  bankName: optionalText(200),
  bankAccount: optionalText(200),
  bankBic: optionalText(200),
  corrAccount: optionalText(200),
  // Branding & document defaults (ТЗ 3.2 + Изменение №1). Defaults keep older
  // callers valid; currency stays USD for the MVP (Change #1).
  brandColor: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "Brand color must be a HEX value like #4F46E5")
    .default("#4F46E5"),
  defaultTaxMode: taxModeSchema.default("EXCLUSIVE"),
  defaultTaxRate: z
    .number({ invalid_type_error: "Tax rate must be a number" })
    .min(0, "Tax rate must be between 0 and 100")
    .max(100, "Tax rate must be between 0 and 100")
    .refine(percentScaleSafe, "Tax rate supports up to 4 decimal places")
    .default(0),
  defaultTaxLabel: z.string().trim().min(1).max(100).default("Sales tax"),
  defaultPaymentTerms: optionalText(2000),
  defaultValidityDays: z
    .number({ invalid_type_error: "Validity must be a number" })
    .int("Validity must be a whole number of days")
    .min(1, "Validity must be at least 1 day")
    .max(365, "Validity must be at most 365 days")
    .default(14),
  defaultNotes: optionalText(3000),
  numberPrefix: z.string().trim().min(1, "Number prefix is required").max(10).default("QT"),
  // Document defaults (Изменение ТЗ №1): drive the PDF page size and the
  // document/public-page language. Defaults keep older callers valid.
  pageSize: z.enum(["LETTER", "A4"]).default("LETTER"),
  documentLocale: z.enum(["en", "ru"]).default("en"),
});

// ---------------------------------------------------------------------------
// Quotes
// ---------------------------------------------------------------------------

export const quoteTypeSchema = z.enum(["QUOTE", "ESTIMATE"]);

/** Nonnegative decimal with at most 3 places (float-safe tolerance). */
export const quantitySchema = z
  .number({ invalid_type_error: "Quantity must be a number" })
  .nonnegative("Quantity must not be negative")
  .refine((value) => Number.isFinite(value) && Math.abs(Math.round(value * 1000) - value * 1000) < 1e-6, {
    message: "Quantity supports up to 3 decimal places",
  })
  .transform((value) => Math.round(value * 1000) / 1000);

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date (YYYY-MM-DD)")
  .refine((value) => !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()), "Use a valid date");

const taxRateInput = z
  .number({ invalid_type_error: "Tax rate must be a number" })
  .min(0, "Tax rate must be between 0 and 100")
  .max(100, "Tax rate must be between 0 and 100")
  .refine(percentScaleSafe, "Tax rate supports up to 4 decimal places");

export const quoteItemSchema = z
  .object({
    name: z.string().trim().min(1, "Item name is required").max(200, "Name must be at most 200 characters"),
    description: optionalText(500),
    unit: optionalText(50),
    quantity: quantitySchema,
    unitPrice: z
      .number({ invalid_type_error: "Price must be a number" })
      .int("Price must be a whole number of cents")
      .min(0, "Price must not be negative")
      .max(1_000_000_000, "Price is too large"),
    discountPercent: z
      .number({ invalid_type_error: "Discount must be a number" })
      .min(0, "Discount must be between 0 and 100")
      .max(100, "Discount must be between 0 and 100")
      .refine(percentScaleSafe, "Discount supports up to 4 decimal places"),
    taxRate: taxRateInput.nullish().transform((value) => value ?? null),
    isSection: z.boolean().default(false),
  })
  .superRefine((value, ctx) => {
    // Pre-DB range check (ТЗ QQ-005): lineTotal is stored in a 32-bit Int
    // column, so reject lines whose gross amount (before discounts) cannot
    // fit before a Prisma write can fail with an unhandled error.
    const scaledGross = Math.round(value.quantity * 1000) * value.unitPrice;
    if (!Number.isFinite(scaledGross) || scaledGross > MAX_STORED_CENTS * 1000 + 999) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quantity"],
        message: `Line amount is too large (the maximum per line is ${(MAX_STORED_CENTS / 100).toLocaleString("en-US")})`,
      });
    }
  });

export type QuoteItemInput = z.infer<typeof quoteItemSchema>;

export const quoteCreateSchema = z.object({
  type: quoteTypeSchema.default("QUOTE"),
  title: optionalText(200),
  clientId: z
    .string()
    .min(1, "Client is required")
    .nullish()
    .transform((value) => value || null),
  issueDate: isoDate,
  validUntil: isoDate.nullish().transform((value) => value || null),
  taxMode: taxModeSchema.default("EXCLUSIVE"),
  taxRate: taxRateInput.default(0),
  discountType: discountTypeSchema.default("NONE"),
  discountValue: z
    .number({ invalid_type_error: "Discount must be a number" })
    .min(0, "Discount must not be negative")
    .max(1_000_000_000, "Discount is too large")
    // PERCENT discounts mirror parsePercent (≤4 decimals); FIXED discounts
    // are integer cents and pass the same check.
    .refine(percentScaleSafe, "Discount supports up to 4 decimal places"),
  notes: optionalText(3000),
  paymentTerms: optionalText(2000),
  items: z.array(quoteItemSchema).min(1, "Add at least one item").max(100, "A document can have at most 100 items"),
});

export type QuoteCreateInput = z.infer<typeof quoteCreateSchema>;

/** Stage 3 scope: only DRAFT documents are editable, so PATCH is a full replace. */
export const quoteUpdateSchema = quoteCreateSchema;

/** Public approve/reject decision from the /q/[token] page (no session). */
export const publicDecisionSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  decisionByName: z
    .string()
    .trim()
    .max(200, "Name is too long")
    .nullish()
    .transform((value) => value || null),
  decisionComment: z
    .string()
    .trim()
    .max(2000, "Comment is too long")
    .nullish()
    .transform((value) => value || null),
});

export type PublicDecisionInput = z.infer<typeof publicDecisionSchema>;

export type CompanyProfileUpdateInput = z.infer<typeof companyProfileUpdateSchema>;
