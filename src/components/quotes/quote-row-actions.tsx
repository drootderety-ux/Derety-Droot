"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { Download, MoreVertical, Pencil, RotateCcw, Trash2, Link2, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ShareQuoteDialog, useShareQuote, type ShareQuoteState } from "@/components/quotes/share-quote-button";
import { api, ApiClientError } from "@/lib/api-client";
import type { QuoteStatus } from "@/lib/quote-filters";
import { availableRowActions, type QuoteRowActionKey } from "@/lib/quote-row-actions";
import { downloadQuotePdf } from "@/lib/pdf-download";
import { useLocale } from "@/components/locale-provider";
import type { AppStrings } from "@/lib/i18n";

/**
 * Document actions shared by the dashboard rows, the mobile bottom sheet and
 * the document card: which actions exist comes from the pure
 * availableRowActions(), and the share/delete dialogs are rendered once per
 * instance regardless of the variant.
 */

interface QuoteActionTarget {
  id: string;
  status: QuoteStatus;
  /** QQ-006: a published link skips the publish confirmation on re-share. */
  publicEnabled?: boolean;
}

interface RowActionsState {
  share: ShareQuoteState;
  confirmDeleteOpen: boolean;
  setConfirmDeleteOpen: (open: boolean) => void;
  busy: boolean;
  error: string | null;
  run: (key: QuoteRowActionKey) => Promise<void>;
  deleteDocument: () => Promise<void>;
  deleting: boolean;
}

function useQuoteRowActions(
  quote: QuoteActionTarget,
  onChanged: () => void,
  /** Called instead of onChanged after a delete — e.g. to leave the card. */
  onDeleted?: () => void
): RowActionsState {
  const { t } = useLocale();
  const share = useShareQuote(quote.id, { status: quote.status, publicEnabled: quote.publicEnabled });
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const run = useCallback(
    async (key: QuoteRowActionKey) => {
      setError(null);
      if (key === "share") {
        await share.share();
        return;
      }
      if (key === "delete") {
        setConfirmDeleteOpen(true);
        return;
      }

      setBusy(true);
      try {
        if (key === "pdf") {
          await downloadQuotePdf(quote.id);
          onChanged();
        } else if (key === "reopen") {
          await api.post(`/api/quotes/${quote.id}/reopen`, {});
          onChanged();
        }
      } catch (cause) {
        setError(cause instanceof ApiClientError ? cause.message : t.dashboard.actionFailed);
      } finally {
        setBusy(false);
      }
    },
    [onChanged, quote.id, share, t.dashboard.actionFailed]
  );

  const deleteDocument = useCallback(async () => {
    setDeleting(true);
    setError(null);
    try {
      await api.delete(`/api/quotes/${quote.id}`);
      setConfirmDeleteOpen(false);
      (onDeleted ?? onChanged)();
    } catch (cause) {
      setError(cause instanceof ApiClientError ? cause.message : t.dashboard.actionFailed);
    } finally {
      setDeleting(false);
    }
  }, [onChanged, onDeleted, quote.id, t.dashboard.actionFailed]);

  return { share, confirmDeleteOpen, setConfirmDeleteOpen, busy, error, run, deleteDocument, deleting };
}

/** Action labels resolve per render — the dictionary follows the user's locale. */
function actionMeta(key: QuoteRowActionKey, t: AppStrings): { label: string; icon: LucideIcon; destructive?: boolean } {
  switch (key) {
    case "edit":
      return { label: t.dashboard.actionEdit, icon: Pencil };
    case "share":
      return { label: t.dashboard.actionShare, icon: Link2 };
    case "pdf":
      return { label: t.dashboard.actionPdf, icon: Download };
    case "reopen":
      return { label: t.dashboard.actionReopen, icon: RotateCcw };
    case "delete":
      return { label: t.dashboard.actionDelete, icon: Trash2, destructive: true };
  }
}

/** Share and delete-confirm dialogs, rendered by both variants. */
function RowActionDialogs({ state }: { state: RowActionsState }) {
  const { t } = useLocale();
  return (
    <>
      <ShareQuoteDialog state={state.share} />
      <Dialog open={state.confirmDeleteOpen} onOpenChange={state.setConfirmDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.dashboard.deleteConfirmTitle}</DialogTitle>
            <DialogDescription>{t.dashboard.deleteConfirmBody}</DialogDescription>
          </DialogHeader>
          {state.error && (
            <p className="text-sm text-destructive" role="alert">
              {state.error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" className="h-11" onClick={() => state.setConfirmDeleteOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button variant="destructive" className="h-11" onClick={() => void state.deleteDocument()} disabled={state.deleting}>
              {state.deleting ? t.common.loading : t.common.delete}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Desktop variant: the row's ⋮ dropdown menu. */
export function QuoteActionsMenu({
  quote,
  onChanged,
  onDeleted,
}: {
  quote: QuoteActionTarget;
  onChanged: () => void;
  onDeleted?: () => void;
}) {
  const { t } = useLocale();
  const state = useQuoteRowActions(quote, onChanged, onDeleted);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11"
            aria-label={t.dashboard.actionsTitle}
            onClick={(event) => event.stopPropagation()}
          >
            <MoreVertical className="h-4 w-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {availableRowActions(quote.status).map((key) => {
            const meta = actionMeta(key, t);
            if (key === "edit") {
              return (
                <DropdownMenuItem key={key} className="h-11" asChild>
                  <Link href={`/quotes/${quote.id}/edit`}>
                    <meta.icon className="h-4 w-4" aria-hidden /> {meta.label}
                  </Link>
                </DropdownMenuItem>
              );
            }
            return (
              <DropdownMenuItem
                key={key}
                className={`h-11${meta.destructive ? " text-destructive" : ""}`}
                disabled={state.busy}
                onSelect={() => void state.run(key)}
              >
                <meta.icon className="h-4 w-4" aria-hidden /> {meta.label}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      <RowActionDialogs state={state} />
    </>
  );
}

/** Mobile variant: a bottom-sheet menu with 44px+ touch targets. */
export function QuoteActionsSheet({ quote, onChanged }: { quote: QuoteActionTarget; onChanged: () => void }) {
  const { t } = useLocale();
  const state = useQuoteRowActions(quote, onChanged);
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        variant="outline"
        className="h-11 w-full"
        aria-label={t.dashboard.actionsTitle}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
      >
        <MoreVertical className="h-4 w-4" aria-hidden /> {t.dashboard.actionsTitle}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xs">
          <DialogHeader>
            <DialogTitle>{t.dashboard.actionsTitle}</DialogTitle>
          </DialogHeader>
          {state.error && (
            <p className="text-sm text-destructive" role="alert">
              {state.error}
            </p>
          )}
          <div className="flex flex-col gap-1">
            {availableRowActions(quote.status).map((key) => {
              const meta = actionMeta(key, t);
              if (key === "edit") {
                return (
                  <Button key={key} variant="outline" className="h-12 justify-start" asChild>
                    <Link href={`/quotes/${quote.id}/edit`}>
                      <meta.icon className="h-4 w-4" aria-hidden /> {meta.label}
                    </Link>
                  </Button>
                );
              }
              return (
                <Button
                  key={key}
                  variant={meta.destructive ? "destructive" : "outline"}
                  className="h-12 justify-start"
                  disabled={state.busy}
                  onClick={() => {
                    setOpen(false);
                    void state.run(key);
                  }}
                >
                  <meta.icon className="h-4 w-4" aria-hidden /> {meta.label}
                </Button>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
      <RowActionDialogs state={state} />
    </>
  );
}
