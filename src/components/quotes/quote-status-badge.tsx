"use client";

// Client component: the labels come from the LocaleProvider via useLocale().
// Rendered both from the client dashboard and from Server Components (the
// /quotes/[quoteId] page) — without this directive the server render of the
// page throws (hooks are not allowed in the RSC layer) and the page 500s.
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import type { QuoteStatus } from "@/lib/quote-filters";
import type { QuoteType } from "@/lib/quote-view-types";
import { useLocale } from "@/components/locale-provider";

/** Colored status badge — the same mapping on the dashboard and the card. */
const STATUS_CLASS: Record<QuoteStatus, string> = {
  DRAFT: "border-transparent bg-muted text-muted-foreground",
  SENT: "border-transparent bg-blue-100 text-blue-800",
  APPROVED: "border-transparent bg-green-100 text-green-800",
  REJECTED: "border-transparent bg-red-100 text-red-800",
};

export function QuoteStatusBadge({ status }: { status: QuoteStatus }) {
  const { t } = useLocale();
  return <Badge className={cn(STATUS_CLASS[status])}>{t.dashboard[`status${status}`]}</Badge>;
}

export function QuoteTypeBadge({ type }: { type: QuoteType }) {
  const { t } = useLocale();
  return <Badge variant="outline">{type === "ESTIMATE" ? t.dashboard.typeESTIMATE : t.dashboard.typeQUOTE}</Badge>;
}

/** Validity window passed while the document is still awaiting a decision. */
export function ExpiredBadge() {
  const { t } = useLocale();
  return <Badge className="border-transparent bg-red-100 text-red-800">{t.expiry.expired}</Badge>;
}

/** Inside the reminder window (Этап 7): deadline is close but not passed. */
export function ExpiringSoonBadge({ daysLeft }: { daysLeft: number }) {
  const { t } = useLocale();
  return <Badge className="border-transparent bg-amber-100 text-amber-800">{t.expiry.expiresSoon(daysLeft)}</Badge>;
}
