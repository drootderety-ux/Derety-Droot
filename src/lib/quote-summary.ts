/**
 * Monthly dashboard summary (ТЗ §4.5, FR-22): how much was issued and how
 * much was approved in a calendar month.
 *
 * Fixed semantics for the MVP:
 * - Month membership is decided by the document's `issueDate`, not
 *   `createdAt` — the spec counts documents "issued in a month", and the
 *   issue date is what appears on the document. A draft created late in the
 *   month and issued in the next one belongs to the next month.
 * - "Issued" means every non-DRAFT status (SENT, APPROVED, REJECTED): the
 *   document reached the client. Drafts were never issued.
 * - "Approved" is APPROVED only. Attribution stays on issueDate (not
 *   decidedAt) so both cards describe the same document set and the numbers
 *   reconcile at a glance; decidedAt is recorded on the document itself.
 * - `quotesCreated` comes from UsageCounter (never decremented on delete) and
 *   is passed in by the caller — this module does no I/O.
 */

/** Half-open month window [start, end) in UTC, matching usagePeriod(). */
export interface MonthRange {
  start: Date;
  end: Date;
}

export interface SummarizableQuote {
  status: string;
  total: number; // minor units
  issueDate: Date;
}

export interface MonthSummary {
  /** Total value of documents issued in the month (SENT+APPROVED+REJECTED). */
  issuedTotal: number; // minor units
  issuedCount: number;
  /** Value of APPROVED documents issued in the month. */
  approvedTotal: number; // minor units
  approvedCount: number;
  /** Value of documents sent and still awaiting a decision (SENT). */
  awaitingTotal: number; // minor units
  awaitingCount: number;
}

/** UTC calendar month containing `now` — the same clock usagePeriod() uses. */
export function monthRangeUtc(now: Date): MonthRange {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return { start, end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)) };
}

/** Month window for a `YYYY-MM` period key, e.g. from a query param. */
export function monthRangeFromPeriod(period: string): MonthRange | null {
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  const year = match ? Number(match[1]) : NaN;
  const month = match ? Number(match[2]) : NaN;
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null;
  const start = new Date(Date.UTC(year, month - 1, 1));
  return { start, end: new Date(Date.UTC(year, month, 1)) };
}

export function summarizeMonth(quotes: SummarizableQuote[], range: MonthRange): MonthSummary {
  const summary: MonthSummary = {
    issuedTotal: 0,
    issuedCount: 0,
    approvedTotal: 0,
    approvedCount: 0,
    awaitingTotal: 0,
    awaitingCount: 0,
  };

  for (const quote of quotes) {
    const inMonth = quote.issueDate >= range.start && quote.issueDate < range.end;
    if (!inMonth || quote.status === "DRAFT") continue;

    summary.issuedTotal += quote.total;
    summary.issuedCount += 1;
    if (quote.status === "APPROVED") {
      summary.approvedTotal += quote.total;
      summary.approvedCount += 1;
    } else if (quote.status === "SENT") {
      summary.awaitingTotal += quote.total;
      summary.awaitingCount += 1;
    }
  }
  return summary;
}
