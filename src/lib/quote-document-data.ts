import type { QuoteDocumentProps } from "@/components/quotes/quote-document";
import { calculateQuote, type QuoteTotals } from "./quote-calc";
import type { DocumentLocale } from "./i18n/document";

/**
 * Builds the unified QuoteDocument props from a persisted Quote (snapshots +
 * stored items) plus the owner's profile settings. Totals are RECOMPUTED with
 * calculateQuote from the stored items — the same server-side source of truth
 * the create/edit routes use — so /print, /q/[token] and the PDF can never
 * disagree with each other or with the stored totals columns.
 */

export interface StoredQuoteItem {
  name: string;
  unit: string | null;
  quantity: number;
  unitPrice: number;
  discountPercent: number;
  taxRate: number | null;
  isSection: boolean;
}

export interface DocumentProfileSettings {
  brandColor: string;
  /** SQLite column is a plain string; coerced to the union below. */
  pageSize: string;
  /** SQLite column is a plain string; coerced to the locale union below. */
  documentLocale: string;
  defaultTaxLabel: string;
  logoUrl?: string | null;
}

export interface DocumentSourceQuote {
  type: string;
  number: string;
  title: string | null;
  issueDate: Date;
  validUntil: Date | null;
  currency: string;
  taxMode: string;
  taxRate: number;
  discountType: string;
  discountValue: number;
  notes: string | null;
  paymentTerms: string | null;
  clientSnapshot: unknown;
  companySnapshot: unknown;
  items: StoredQuoteItem[];
}

/** Snapshots are Prisma Json; reads are defensive by shape, not by casting blindly. */
export function snapshotField(snapshot: unknown, key: string): string | null {
  if (!snapshot || typeof snapshot !== "object") return null;
  const value = (snapshot as Record<string, unknown>)[key];
  return typeof value === "string" && value !== "" ? value : null;
}

function totalsFrom(quote: DocumentSourceQuote): QuoteTotals {
  return calculateQuote({
    items: quote.items.map((item) => ({
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discountPercent: item.discountPercent,
      taxRate: item.taxRate,
      isSection: item.isSection,
    })),
    discountType: quote.discountType === "PERCENT" ? "PERCENT" : quote.discountType === "FIXED" ? "FIXED" : "NONE",
    discountValue: quote.discountValue,
    taxMode: quote.taxMode === "NONE" ? "NONE" : quote.taxMode === "INCLUSIVE" ? "INCLUSIVE" : "EXCLUSIVE",
    taxRate: quote.taxRate,
  });
}

function isoDate(date: Date | null): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

export function buildDocumentProps(
  quote: DocumentSourceQuote,
  profile: DocumentProfileSettings,
  watermark: boolean
): QuoteDocumentProps {
  const clientName = snapshotField(quote.clientSnapshot, "name");
  const totals = totalsFrom(quote);

  return {
    company: {
      companyName: snapshotField(quote.companySnapshot, "companyName") ?? "",
      legalName: snapshotField(quote.companySnapshot, "legalName"),
      address: snapshotField(quote.companySnapshot, "address"),
      phone: snapshotField(quote.companySnapshot, "phone"),
      email: snapshotField(quote.companySnapshot, "email"),
      website: snapshotField(quote.companySnapshot, "website"),
      logoUrl: profile.logoUrl ?? null,
      brandColor: profile.brandColor,
      pageSize: profile.pageSize === "A4" ? "A4" : "LETTER",
    },
    client: clientName
      ? {
          name: clientName,
          email: snapshotField(quote.clientSnapshot, "email"),
          phone: snapshotField(quote.clientSnapshot, "phone"),
          address: snapshotField(quote.clientSnapshot, "address"),
        }
      : null,
    documentType: quote.type === "ESTIMATE" ? "ESTIMATE" : "QUOTE",
    number: quote.number,
    title: quote.title,
    issueDate: isoDate(quote.issueDate) ?? new Date().toISOString().slice(0, 10),
    validUntil: isoDate(quote.validUntil),
    currency: quote.currency,
    taxMode: quote.taxMode === "NONE" ? "NONE" : quote.taxMode === "INCLUSIVE" ? "INCLUSIVE" : "EXCLUSIVE",
    taxLabel: profile.defaultTaxLabel,
    discountType: quote.discountType === "PERCENT" ? "PERCENT" : quote.discountType === "FIXED" ? "FIXED" : "NONE",
    // Display value: percent as-is; FIXED is stored in minor units, shown in dollars.
    discountValue: quote.discountType === "PERCENT" ? quote.discountValue : quote.discountValue / 100,
    notes: quote.notes,
    paymentTerms: quote.paymentTerms,
    items: quote.items.map((item, index) => ({
      name: item.name,
      unit: item.isSection ? null : item.unit,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineTotal: totals.lineItems[index]?.lineTotal ?? 0,
      isSection: item.isSection,
    })),
    totals,
    watermark,
    locale: profile.documentLocale === "ru" ? "ru" : "en",
  };
}
