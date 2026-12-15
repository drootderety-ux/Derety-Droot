/** Client-side types for the dashboard and document card (dates as ISO strings). */

import type { QuoteStatus } from "@/lib/quote-filters";

export type QuoteType = "QUOTE" | "ESTIMATE";

export interface QuoteListItemDto {
  id: string;
  number: string;
  type: QuoteType;
  status: QuoteStatus;
  title: string | null;
  /** From the client snapshot — the immutable name captured at issue time. */
  clientName: string | null;
  total: number; // minor units
  currency: string;
  issueDate: string;
  validUntil: string | null;
  viewCount: number;
  publicEnabled: boolean;
  sentAt: string | null;
  lastViewedAt: string | null;
  decidedAt: string | null;
  decisionByName: string | null;
}

export type QuoteStatusCounts = Record<QuoteStatus, number>;

export interface QuoteListResponse {
  items: QuoteListItemDto[];
  total: number;
  page: number;
  pageSize: number;
  /** Counts per status for the current search/month, ignoring the status filter. */
  statusCounts: QuoteStatusCounts;
}

export interface QuoteSummaryResponse {
  period: string; // "YYYY-MM"
  quotesCreated: number;
  issuedTotal: number; // minor units
  issuedCount: number;
  approvedTotal: number; // minor units
  approvedCount: number;
  awaitingTotal: number; // minor units
  awaitingCount: number;
}

export interface MeResponse {
  user: { id: string; email: string; locale: string };
  entitlements: {
    planId: "FREE" | "PRO";
    isProActive: boolean;
    maxQuotesPerMonth: number | null;
    watermark: boolean;
    viewNotifications: boolean;
  };
  usage: { period: string; quotesCreated: number };
}
