import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import type { QuoteStatus } from "@/lib/quote-filters";
import type { QuoteType } from "@/lib/quote-view-types";
import { en } from "@/lib/i18n/en";

/** Colored status badge — the same mapping on the dashboard and the card. */
const STATUS_CLASS: Record<QuoteStatus, string> = {
  DRAFT: "border-transparent bg-muted text-muted-foreground",
  SENT: "border-transparent bg-blue-100 text-blue-800",
  APPROVED: "border-transparent bg-green-100 text-green-800",
  REJECTED: "border-transparent bg-red-100 text-red-800",
};

const STATUS_LABEL: Record<QuoteStatus, string> = {
  DRAFT: en.dashboard.statusDRAFT,
  SENT: en.dashboard.statusSENT,
  APPROVED: en.dashboard.statusAPPROVED,
  REJECTED: en.dashboard.statusREJECTED,
};

export function QuoteStatusBadge({ status }: { status: QuoteStatus }) {
  return <Badge className={cn(STATUS_CLASS[status])}>{STATUS_LABEL[status]}</Badge>;
}

export function QuoteTypeBadge({ type }: { type: QuoteType }) {
  return <Badge variant="outline">{type === "ESTIMATE" ? en.dashboard.typeESTIMATE : en.dashboard.typeQUOTE}</Badge>;
}

/** Validity window passed while the document is still awaiting a decision. */
export function ExpiredBadge() {
  return <Badge className="border-transparent bg-red-100 text-red-800">{en.dashboard.expired}</Badge>;
}
