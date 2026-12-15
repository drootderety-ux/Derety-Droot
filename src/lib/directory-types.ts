/** Shared UI types for directory pages. Serialized API shapes (dates as ISO strings). */

export interface ClientDto {
  id: string;
  name: string;
  contactPerson: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  taxId: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CatalogItemDto {
  id: string;
  name: string;
  description: string | null;
  unit: string | null;
  unitPrice: number; // minor units (cents)
  taxRate: number | null;
  category: string | null;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface QuoteSummaryDto {
  id: string;
  number: string;
  title: string | null;
  status: "DRAFT" | "SENT" | "APPROVED" | "REJECTED";
  total: number; // minor units
  currency: string;
  issueDate: string;
}

export interface ClientListResponse {
  clients: ClientDto[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ClientDetailResponse {
  client: ClientDto;
  quotes: QuoteSummaryDto[];
  approvedTotal: number; // minor units, all-time approved
}

export interface CatalogListResponse {
  items: CatalogItemDto[];
  total: number;
  page: number;
  pageSize: number;
}

/** Formats minor units (cents) as USD, e.g. 123456 -> "$1,234.56". */
export function formatUsd(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

/** Serialized CompanyProfile as returned by /api/settings/company. */
export interface CompanyProfileDto {
  id: string;
  companyName: string;
  legalName: string | null;
  taxId: string | null;
  licenseNumber: string | null;
  regNumber: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  bankName: string | null;
  bankAccount: string | null;
  bankBic: string | null;
  corrAccount: string | null;
  logoUrl: string | null;
  brandColor: string;
  currency: string;
  defaultTaxMode: "NONE" | "EXCLUSIVE" | "INCLUSIVE";
  defaultTaxRate: number;
  defaultTaxLabel: string;
  defaultPaymentTerms: string | null;
  defaultValidityDays: number;
  defaultNotes: string | null;
  numberPrefix: string;
  pageSize: "LETTER" | "A4";
  documentLocale: "en" | "ru";
}
