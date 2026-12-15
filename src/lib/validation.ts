import { z } from "zod";

export const passwordSchema = z.string().min(8, "Password must be at least 8 characters");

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

export type RegisterInput = z.infer<typeof registerSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

/** Optional string field: absent -> null on create, "" -> null, undefined leaves it untouched (PATCH). */
const optionalText = (max: number) =>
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
});

export type CompanyProfileUpdateInput = z.infer<typeof companyProfileUpdateSchema>;
