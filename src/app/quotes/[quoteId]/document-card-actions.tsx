"use client";

import { useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { QuoteActionsMenu } from "@/components/quotes/quote-row-actions";
import { ShareQuoteButton } from "@/components/quotes/share-quote-button";
import type { QuoteStatus } from "@/lib/quote-filters";
import { useLocale } from "@/components/locale-provider";

/**
 * Action bar on the document card. Reopen/PDF/delete reuse the dashboard's
 * action menu; a delete navigates back to the dashboard because this document
 * no longer exists.
 */
export function DocumentCardActions({
  quoteId,
  status,
  publicEnabled,
}: {
  quoteId: string;
  status: QuoteStatus;
  publicEnabled?: boolean;
}) {
  const { t } = useLocale();
  const router = useRouter();

  const onChanged = useCallback(() => router.refresh(), [router]);
  const onDeleted = useCallback(() => router.push("/dashboard"), [router]);

  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === "DRAFT" ? (
        <Button className="h-11" asChild>
          <Link href={`/quotes/${quoteId}/edit`}>
            <Pencil className="h-4 w-4" aria-hidden /> {t.dashboard.actionEdit}
          </Link>
        </Button>
      ) : null}
      <ShareQuoteButton quoteId={quoteId} status={status} publicEnabled={publicEnabled} />
      <QuoteActionsMenu quote={{ id: quoteId, status }} onChanged={onChanged} onDeleted={onDeleted} />
    </div>
  );
}
