/**
 * Pure parser for the document-list query string. The route handler stays a
 * thin shell; every default and clamp here is unit-tested.
 */

export const QUOTE_STATUSES = ["DRAFT", "SENT", "APPROVED", "REJECTED"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const QUOTE_SORT_KEYS = ["createdAt", "issueDate", "total", "number"] as const;
export type QuoteSortKey = (typeof QUOTE_SORT_KEYS)[number];

export type SortDirection = "asc" | "desc";

export interface QuoteListQuery {
  /** Empty array means "all statuses". Duplicates and unknowns are dropped. */
  statuses: QuoteStatus[];
  search: string;
  sort: QuoteSortKey;
  sortDir: SortDirection;
  page: number;
  /** `YYYY-MM` issue-month filter, or null for "any month". */
  month: string | null;
}

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export function parseQuoteListQuery(params: URLSearchParams): QuoteListQuery {
  const statuses = Array.from(
    new Set(
      (params.get("status") ?? "")
        .split(",")
        .map((value) => value.trim().toUpperCase())
        .filter((value): value is QuoteStatus => (QUOTE_STATUSES as readonly string[]).includes(value))
    )
  );

  const sortParam = params.get("sort") ?? "";
  const sort = (QUOTE_SORT_KEYS as readonly string[]).includes(sortParam)
    ? (sortParam as QuoteSortKey)
    : "createdAt";

  const sortDir = params.get("sortDir") === "asc" ? "asc" : "desc";

  const page = Math.max(1, Math.floor(Number(params.get("page") ?? "1")) || 1);

  const monthParam = params.get("month") ?? "";
  const month = MONTH_PATTERN.test(monthParam) ? monthParam : null;

  return { statuses, search: params.get("search")?.trim().slice(0, 200) ?? "", sort, sortDir, page, month };
}

export function quoteListQueryString(query: Partial<QuoteListQuery>): string {
  const params = new URLSearchParams();
  if (query.statuses?.length) params.set("status", query.statuses.join(","));
  if (query.search) params.set("search", query.search);
  if (query.sort && query.sort !== "createdAt") params.set("sort", query.sort);
  if (query.sortDir && query.sortDir !== "desc") params.set("sortDir", query.sortDir);
  if (query.page && query.page > 1) params.set("page", String(query.page));
  if (query.month) params.set("month", query.month);
  return params.toString();
}
