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
