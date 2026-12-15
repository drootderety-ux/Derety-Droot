"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FileText, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { QuoteStatusBadge, QuoteTypeBadge, ExpiredBadge } from "@/components/quotes/quote-status-badge";
import { QuoteActionsMenu, QuoteActionsSheet } from "@/components/quotes/quote-row-actions";
import { useAsyncData } from "@/hooks/use-async-data";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { api, ApiClientError } from "@/lib/api-client";
import { parseQuoteListQuery, quoteListQueryString, QUOTE_STATUSES, type QuoteStatus } from "@/lib/quote-filters";
import { formatUsd } from "@/lib/directory-types";
import { usagePeriod } from "@/lib/usage-period";
import type { MeResponse, QuoteListResponse, QuoteListItemDto, QuoteSummaryResponse } from "@/lib/quote-view-types";
import { en } from "@/lib/i18n/en";

const DATE_FORMAT = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const DATETIME_FORMAT = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

function monthLabel(period: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${period}-01T00:00:00Z`)
  );
}

/** The current month plus the five before it, newest first. */
function monthOptions(current: string): string[] {
  const options: string[] = [];
  const now = new Date(`${current}-01T00:00:00Z`);
  for (let offset = 0; offset < 6; offset++) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
    options.push(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return options;
}

function SummaryCard({
  label,
  value,
  hint,
  loading,
}: {
  label: string;
  value: string;
  hint?: string;
  loading: boolean;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-sm text-muted-foreground">{label}</p>
        {loading ? (
          <Skeleton className="mt-2 h-7 w-24" aria-hidden />
        ) : (
          <p className="mt-1 text-2xl font-semibold tracking-tight">{value}</p>
        )}
        {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

function ListSkeleton({ mobile }: { mobile?: boolean }) {
  return (
    <div className={mobile ? "space-y-2 md:hidden" : "hidden md:block"} aria-hidden>
      {Array.from({ length: 5 }).map((_, index) => (
        <Skeleton key={index} className="h-16 w-full" />
      ))}
    </div>
  );
}

function isExpired(quote: QuoteListItemDto, now: number): boolean {
  return quote.status === "SENT" && quote.validUntil !== null && Date.parse(quote.validUntil) < now;
}

function DesktopTable({
  quotes,
  now,
  onChanged,
  onOpen,
}: {
  quotes: QuoteListItemDto[];
  now: number;
  onChanged: () => void;
  onOpen: (quoteId: string) => void;
}) {
  return (
    <div className="hidden overflow-x-auto rounded-md border md:block">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-muted/50 text-left text-muted-foreground">
            <th className="px-3 py-2 font-medium">{en.dashboard.columnNumber}</th>
            <th className="px-3 py-2 font-medium">{en.dashboard.columnClient}</th>
            <th className="px-3 py-2 font-medium">{en.dashboard.columnStatus}</th>
            <th className="px-3 py-2 text-right font-medium">{en.dashboard.columnTotal}</th>
            <th className="px-3 py-2 font-medium">{en.dashboard.columnIssueDate}</th>
            <th className="px-3 py-2 font-medium">{en.dashboard.columnViews}</th>
            <th className="w-12 px-3 py-2" aria-label={en.dashboard.actionsTitle} />
          </tr>
        </thead>
        <tbody>
          {quotes.map((quote) => (
            <tr
              key={quote.id}
              className="cursor-pointer border-b transition-colors last:border-b-0 hover:bg-accent/40"
              onClick={() => onOpen(quote.id)}
            >
              <td className="px-3 py-3">
                <p className="font-medium">{quote.number}</p>
                {quote.title ? <p className="truncate text-xs text-muted-foreground">{quote.title}</p> : null}
              </td>
              <td className="px-3 py-3">
                <p>{quote.clientName ?? "—"}</p>
                <QuoteTypeBadge type={quote.type} />
              </td>
              <td className="px-3 py-3">
                <div className="flex flex-wrap items-center gap-1">
                  <QuoteStatusBadge status={quote.status} />
                  {isExpired(quote, now) ? <ExpiredBadge /> : null}
                </div>
              </td>
              <td className="px-3 py-3 text-right font-medium">{formatUsd(quote.total)}</td>
              <td className="px-3 py-3">{DATE_FORMAT.format(new Date(quote.issueDate))}</td>
              <td className="px-3 py-3">
                <p>{quote.viewCount > 0 ? en.dashboard.viewsCount(quote.viewCount) : en.dashboard.neverViewed}</p>
                {quote.lastViewedAt ? (
                  <p className="text-xs text-muted-foreground">{DATETIME_FORMAT.format(new Date(quote.lastViewedAt))}</p>
                ) : null}
              </td>
              <td className="px-3 py-3 text-right" onClick={(event) => event.stopPropagation()}>
                <QuoteActionsMenu quote={quote} onChanged={onChanged} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MobileCard({ quote, now, onChanged, onOpen }: { quote: QuoteListItemDto; now: number; onChanged: () => void; onOpen: (quoteId: string) => void }) {
  return (
    <Card className="cursor-pointer transition-colors hover:bg-accent/40" onClick={() => onOpen(quote.id)}>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium">{quote.number}</p>
            {quote.title ? <p className="truncate text-sm text-muted-foreground">{quote.title}</p> : null}
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
            <QuoteTypeBadge type={quote.type} />
            <QuoteStatusBadge status={quote.status} />
            {isExpired(quote, now) ? <ExpiredBadge /> : null}
          </div>
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">{en.dashboard.columnClient}</span>
          <span>{quote.clientName ?? "—"}</span>
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">{en.dashboard.columnIssueDate}</span>
          <span>{DATE_FORMAT.format(new Date(quote.issueDate))}</span>
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">{en.dashboard.columnViews}</span>
          <span className="text-right">
            {quote.viewCount > 0 ? en.dashboard.viewsCount(quote.viewCount) : en.dashboard.neverViewed}
            {quote.lastViewedAt ? (
              <span className="block text-xs text-muted-foreground">
                {DATETIME_FORMAT.format(new Date(quote.lastViewedAt))}
              </span>
            ) : null}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 border-t pt-3">
          <span className="text-lg font-semibold">{formatUsd(quote.total)}</span>
          <div className="w-40">
            <QuoteActionsSheet quote={quote} onChanged={onChanged} />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function DashboardView() {
  const router = useRouter();
  const searchParams = useSearchParams();

  // Filters live in the query string (shareable, back-button friendly);
  // the search input itself stays local and is debounced into the list fetch.
  const parsed = useMemo(() => parseQuoteListQuery(new URLSearchParams(searchParams.toString())), [searchParams]);
  const summaryPeriod = parsed.month ?? usagePeriod();

  const [searchInput, setSearchInput] = useState("");
  const search = useDebouncedValue(searchInput, 300);

  function setParams(update: Record<string, string | null>) {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(update)) {
      if (value === null || value === "") params.delete(key);
      else params.set(key, value);
    }
    params.delete("page"); // any filter change resets pagination
    router.replace(`/dashboard?${params.toString()}`, { scroll: false });
  }

  function toggleStatus(status: QuoteStatus) {
    const next = parsed.statuses.includes(status)
      ? parsed.statuses.filter((value) => value !== status)
      : [...parsed.statuses, status];
    setParams({ status: next.length > 0 ? next.join(",") : null });
  }

  const listQueryString = useMemo(
    () => quoteListQueryString({ ...parsed, search }),
    [parsed, search]
  );
  const list = useAsyncData<QuoteListResponse>(
    () => api.get<QuoteListResponse>(`/api/quotes?${listQueryString}`),
    [listQueryString]
  );
  const summary = useAsyncData<QuoteSummaryResponse>(
    () => api.get<QuoteSummaryResponse>(`/api/quotes/summary?month=${summaryPeriod}`),
    [summaryPeriod]
  );
  const me = useAsyncData<MeResponse>(() => api.get<MeResponse>("/api/me"), []);

  const reloadAll = () => {
    list.reload();
    summary.reload();
    me.reload();
  };

  const openDocument = (quoteId: string) => router.push(`/quotes/${quoteId}`);

  const now = Date.now();
  const quotes = list.data?.items ?? [];
  const pageCount = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;
  const limitReached =
    me.data !== null &&
    me.data.entitlements.maxQuotesPerMonth !== null &&
    me.data.usage.quotesCreated >= me.data.entitlements.maxQuotesPerMonth;
  const hasFilters = parsed.statuses.length > 0 || search.length > 0 || Boolean(parsed.month);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{en.dashboard.title}</h1>
          <p className="text-sm text-muted-foreground">{en.dashboard.subtitle}</p>
        </div>
        <Button
          className="h-11"
          disabled={limitReached}
          title={limitReached ? en.dashboard.limitReachedBanner : undefined}
          asChild
        >
          <Link href="/quotes/new">
            <Plus className="h-4 w-4" aria-hidden /> {en.dashboard.newDocument}
          </Link>
        </Button>
      </div>

      {limitReached ? (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm">{en.dashboard.limitReachedBanner}</p>
            <Button className="h-11 shrink-0" asChild>
              <Link href="/pricing">{en.dashboard.upgrade}</Link>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryCard
          label={en.dashboard.cardCreated}
          loading={me.loading}
          value={
            me.data?.entitlements.maxQuotesPerMonth != null
              ? en.dashboard.cardCreatedLimited(me.data.usage.quotesCreated, me.data.entitlements.maxQuotesPerMonth)
              : en.dashboard.cardCreatedUnlimited(me.data?.usage.quotesCreated ?? 0)
          }
          hint={monthLabel(summaryPeriod)}
        />
        <SummaryCard
          label={en.dashboard.cardIssued}
          loading={summary.loading}
          value={formatUsd(summary.data?.issuedTotal ?? 0)}
          hint={summary.data ? en.dashboard.documentsCount(summary.data.issuedCount) : undefined}
        />
        <SummaryCard
          label={en.dashboard.cardApproved}
          loading={summary.loading}
          value={formatUsd(summary.data?.approvedTotal ?? 0)}
          hint={summary.data ? en.dashboard.documentsCount(summary.data.approvedCount) : undefined}
        />
        <SummaryCard
          label={en.dashboard.cardAwaiting}
          loading={summary.loading}
          value={formatUsd(summary.data?.awaitingTotal ?? 0)}
          hint={summary.data ? en.dashboard.documentsCount(summary.data.awaitingCount) : undefined}
        />
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 sm:flex-row">
          <Input
            type="search"
            className="h-11"
            placeholder={en.dashboard.searchPlaceholder}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            aria-label={en.common.search}
          />
          <div className="flex gap-2">
            <select
              className="h-11 rounded-md border bg-background px-3 text-sm"
              value={parsed.month ?? ""}
              onChange={(event) => setParams({ month: event.target.value || null })}
              aria-label={en.dashboard.month}
            >
              <option value="">{en.dashboard.monthAll}</option>
              {monthOptions(usagePeriod()).map((period) => (
                <option key={period} value={period}>
                  {monthLabel(period)}
                </option>
              ))}
            </select>
            <select
              className="h-11 rounded-md border bg-background px-3 text-sm"
              value={`${parsed.sort}:${parsed.sortDir}`}
              onChange={(event) => {
                const [sort, sortDir] = event.target.value.split(":");
                setParams({ sort: sort === "createdAt" ? null : sort, sortDir: sortDir === "desc" ? null : sortDir });
              }}
              aria-label={en.dashboard.sortBy}
            >
              <option value="createdAt:desc">{en.dashboard.sortCreatedAt}</option>
              <option value="issueDate:desc">{en.dashboard.sortIssueDate}</option>
              <option value="total:desc">{en.dashboard.sortTotal}</option>
              <option value="number:asc">{en.dashboard.sortNumber}</option>
              <option value="createdAt:asc">
                {en.dashboard.sortCreatedAt} ({en.dashboard.sortAsc.toLowerCase()})
              </option>
              <option value="total:asc">
                {en.dashboard.sortTotal} ({en.dashboard.sortAsc.toLowerCase()})
              </option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label={en.dashboard.columnStatus}>
          <Button
            variant={parsed.statuses.length === 0 ? "secondary" : "outline"}
            className="h-9"
            onClick={() => setParams({ status: null })}
          >
            {en.dashboard.filterAll}
            {list.data ? ` (${list.data.total})` : ""}
          </Button>
          {QUOTE_STATUSES.map((status) => (
            <Button
              key={status}
              variant={parsed.statuses.includes(status) ? "secondary" : "outline"}
              className="h-9"
              aria-pressed={parsed.statuses.includes(status)}
              onClick={() => toggleStatus(status)}
            >
              {en.dashboard[`status${status}`]}
              {list.data ? ` (${list.data.statusCounts[status]})` : ""}
            </Button>
          ))}
        </div>
      </div>

      {list.error ? (
        <Card>
          <CardContent className="flex flex-col items-start gap-3 p-6">
            <p className="text-sm text-destructive">{list.error.message}</p>
            <Button variant="outline" className="h-11" onClick={list.reload}>
              {en.common.retry}
            </Button>
          </CardContent>
        </Card>
      ) : list.loading && !list.data ? (
        <>
          <ListSkeleton />
          <ListSkeleton mobile />
        </>
      ) : quotes.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <FileText className="h-10 w-10 text-muted-foreground" aria-hidden />
            <div>
              <p className="font-medium">{hasFilters ? en.dashboard.emptySearch : en.dashboard.empty}</p>
              {!hasFilters ? <p className="text-sm text-muted-foreground">{en.dashboard.emptyHint}</p> : null}
            </div>
            {!hasFilters ? (
              <Button className="h-11" asChild>
                <Link href="/quotes/new">
                  <Plus className="h-4 w-4" aria-hidden /> {en.dashboard.newDocument}
                </Link>
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <>
          <DesktopTable quotes={quotes} now={now} onChanged={reloadAll} onOpen={openDocument} />
          <div className="space-y-2 md:hidden">
            {quotes.map((quote) => (
              <MobileCard key={quote.id} quote={quote} now={now} onChanged={reloadAll} onOpen={openDocument} />
            ))}
          </div>

          {pageCount > 1 ? (
            <div className="flex items-center justify-between">
              <Button
                variant="outline"
                className="h-11"
                disabled={parsed.page <= 1}
                onClick={() => setParams({ page: String(parsed.page - 1) })}
              >
                {en.dashboard.paginationPrev}
              </Button>
              <p className="text-sm text-muted-foreground">{en.dashboard.paginationOf(parsed.page, pageCount)}</p>
              <Button
                variant="outline"
                className="h-11"
                disabled={parsed.page >= pageCount}
                onClick={() => setParams({ page: String(parsed.page + 1) })}
              >
                {en.dashboard.paginationNext}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
