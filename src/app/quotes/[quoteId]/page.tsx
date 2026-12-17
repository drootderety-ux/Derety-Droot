import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Eye } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { AppShell } from "@/components/app-shell";
import { QuoteDocument } from "@/components/quotes/quote-document";
import { QuoteStatusBadge, QuoteTypeBadge, ExpiredBadge } from "@/components/quotes/quote-status-badge";
import { getActivePageUser } from "@/lib/page-auth";
import { prisma } from "@/lib/prisma";
import { getEntitlements } from "@/config/pricing";
import { snapshotField, buildDocumentProps } from "@/lib/quote-document-data";
import { formatUsd } from "@/lib/directory-types";
import { getAppStrings, formatDateTime, intlLocale } from "@/lib/i18n";
import { DocumentCardActions } from "./document-card-actions";

export const metadata = {
  title: "Document — QuickQuote",
};

function eventLabel(type: string, t: ReturnType<typeof getAppStrings>): string {
  const labels = t.events as Record<string, string>;
  return labels[type] ?? type;
}

/**
 * Document card (ТЗ §4.5): full document, the QuoteEvent timeline, and all
 * owner actions. The client decision is shown with its exact date and time —
 * the spec requires the cabinet to record when a document became Approved.
 */
export default async function QuoteCardPage({ params }: { params: { quoteId: string } }) {
  // Same session recheck as the API routes: a bare JWT alone no longer
  // opens the document (owner review round 4 — revoked sessions die here too).
  const userId = await getActivePageUser();
  if (!userId) redirect("/login");

  const quote = await prisma.quote.findFirst({
    where: { id: params.quoteId, userId, deletedAt: null },
    include: {
      items: { orderBy: { position: "asc" } },
      events: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!quote) notFound();

  const [user, profile] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { plan: true, proUntil: true, locale: true } }),
    prisma.companyProfile.findUnique({
      where: { userId },
      select: { brandColor: true, pageSize: true, documentLocale: true, defaultTaxLabel: true, logoUrl: true },
    }),
  ]);
  const watermark = getEntitlements(user ?? { plan: "FREE", proUntil: null }).watermark;
  const clientName = snapshotField(quote.clientSnapshot, "name");

  // UI strings follow the signed-in user's locale; the document template keeps
  // its own documentLocale (resolved inside buildDocumentProps).
  const t = getAppStrings(user?.locale);
  const intlTag = intlLocale(user?.locale);

  const expired = quote.status === "SENT" && quote.validUntil !== null && quote.validUntil.getTime() < Date.now();

  return (
    <AppShell>
      <main className="container mx-auto max-w-5xl space-y-6 px-4 py-8">
      <Link href="/dashboard" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {t.document.backToDashboard}
      </Link>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">{quote.number}</h1>
            <QuoteTypeBadge type={quote.type === "ESTIMATE" ? "ESTIMATE" : "QUOTE"} />
            <QuoteStatusBadge status={quote.status as "DRAFT" | "SENT" | "APPROVED" | "REJECTED"} />
            {expired ? <ExpiredBadge /> : null}
          </div>
          {quote.title ? <p className="text-muted-foreground">{quote.title}</p> : null}
          <p className="text-sm text-muted-foreground">
            {clientName ?? "—"} · {formatUsd(quote.total)} {quote.currency}
          </p>
        </div>
        <DocumentCardActions
          quoteId={quote.id}
          status={quote.status as "DRAFT" | "SENT" | "APPROVED" | "REJECTED"}
          publicEnabled={quote.publicEnabled}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4 text-sm">
            <p className="text-muted-foreground">{t.quotes.issueDate}</p>
            <p className="font-medium">{formatDateTime(intlTag, quote.issueDate)} UTC</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-sm">
            <p className="text-muted-foreground">{t.quotes.validUntil}</p>
            <p className="font-medium">{quote.validUntil ? formatDateTime(intlTag, quote.validUntil) + " UTC" : "—"}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-sm">
            <p className="text-muted-foreground">{t.document.decision}</p>
            {quote.decidedAt ? (
              <>
                {/* Fixed decision date and time, per the ТЗ cabinet requirement. */}
                <p className="font-medium">
                  {t.document.decidedAt(formatDateTime(intlTag, quote.decidedAt))} UTC
                </p>
                {quote.decisionByName ? (
                  <p className="text-xs text-muted-foreground">{t.document.decisionBy(quote.decisionByName)}</p>
                ) : null}
              </>
            ) : (
              <p className="font-medium">{t.document.noDecision}</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-sm">
            <p className="text-muted-foreground">{t.document.publicLink}</p>
            <p className="font-medium">
              <Badge variant={quote.publicEnabled ? "default" : "muted"}>
                {quote.publicEnabled ? t.document.publicLinkOn : t.document.publicLinkOff}
              </Badge>
            </p>
            <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
              <Eye className="h-3 w-3" aria-hidden /> {t.dashboard.viewsCount(quote.viewCount)}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardContent className="p-4">
          <p className="mb-3 text-sm font-medium">{t.document.timeline}</p>
          {quote.events.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.document.timelineEmpty}</p>
          ) : (
            <ol className="space-y-2">
              {quote.events.map((event) => {
                const meta = event.meta as { previousStatus?: unknown } | null;
                const reopenedFrom = event.type === "REOPENED" && typeof meta?.previousStatus === "string"
                  ? ` (${eventLabel(meta.previousStatus, t)})`
                  : "";
                return (
                  <li key={event.id} className="flex items-center justify-between gap-3 border-b pb-2 text-sm last:border-b-0 last:pb-0">
                    <span className="font-medium">
                      {eventLabel(event.type, t)}
                      {reopenedFrom}
                    </span>
                    <span className="shrink-0 text-muted-foreground">{formatDateTime(intlTag, event.createdAt)} UTC</span>
                  </li>
                );
              })}
            </ol>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="overflow-hidden p-0">
          <QuoteDocument
            {...buildDocumentProps(
              quote,
              profile ?? { brandColor: "#4F46E5", pageSize: "LETTER", documentLocale: "en", defaultTaxLabel: "Sales tax" },
              watermark
            )}
          />
        </CardContent>
      </Card>
      </main>
    </AppShell>
  );
}
