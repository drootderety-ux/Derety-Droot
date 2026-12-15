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
import { en } from "@/lib/i18n/en";

/**
 * Document actions shared by the dashboard rows, the mobile bottom sheet and
 * the document card: which actions exist comes from the pure
 * availableRowActions(), and the share/delete dialogs are rendered once per
 * instance regardless of the variant.
 */

interface QuoteActionTarget {
  id: string;
  status: QuoteStatus;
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
  const share = useShareQuote(quote.id);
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
        setError(cause instanceof ApiClientError ? cause.message : en.dashboard.actionFailed);
      } finally {
        setBusy(false);
      }
    },
    [onChanged, quote.id, share]
  );

  const deleteDocument = useCallback(async () => {
    setDeleting(true);
    setError(null);
    try {
      await api.delete(`/api/quotes/${quote.id}`);
      setConfirmDeleteOpen(false);
      (onDeleted ?? onChanged)();
    } catch (cause) {
      setError(cause instanceof ApiClientError ? cause.message : en.dashboard.actionFailed);
    } finally {
      setDeleting(false);
    }
  }, [onChanged, onDeleted, quote.id]);

  return { share, confirmDeleteOpen, setConfirmDeleteOpen, busy, error, run, deleteDocument, deleting };
}

const ACTION_META: Record<QuoteRowActionKey, { label: string; icon: LucideIcon; destructive?: boolean }> = {
  edit: { label: en.dashboard.actionEdit, icon: Pencil },
  share: { label: en.dashboard.actionShare, icon: Link2 },
  pdf: { label: en.dashboard.actionPdf, icon: Download },
  reopen: { label: en.dashboard.actionReopen, icon: RotateCcw },
  delete: { label: en.dashboard.actionDelete, icon: Trash2, destructive: true },
};

/** Share and delete-confirm dialogs, rendered by both variants. */
function RowActionDialogs({ state }: { state: RowActionsState }) {
  return (
    <>
      <ShareQuoteDialog state={state.share} />
      <Dialog open={state.confirmDeleteOpen} onOpenChange={state.setConfirmDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{en.dashboard.deleteConfirmTitle}</DialogTitle>
            <DialogDescription>{en.dashboard.deleteConfirmBody}</DialogDescription>
          </DialogHeader>
          {state.error && (
            <p className="text-sm text-destructive" role="alert">
              {state.error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" className="h-11" onClick={() => state.setConfirmDeleteOpen(false)}>
              {en.common.cancel}
            </Button>
            <Button variant="destructive" className="h-11" onClick={() => void state.deleteDocument()} disabled={state.deleting}>
              {state.deleting ? en.common.loading : en.common.delete}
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
  const state = useQuoteRowActions(quote, onChanged, onDeleted);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11"
            aria-label={en.dashboard.actionsTitle}
            onClick={(event) => event.stopPropagation()}
          >
            <MoreVertical className="h-4 w-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {availableRowActions(quote.status).map((key) => {
            const meta = ACTION_META[key];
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
  const state = useQuoteRowActions(quote, onChanged);
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        variant="outline"
        className="h-11 w-full"
        aria-label={en.dashboard.actionsTitle}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
      >
        <MoreVertical className="h-4 w-4" aria-hidden /> {en.dashboard.actionsTitle}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xs">
          <DialogHeader>
            <DialogTitle>{en.dashboard.actionsTitle}</DialogTitle>
          </DialogHeader>
          {state.error && (
            <p className="text-sm text-destructive" role="alert">
              {state.error}
            </p>
          )}
          <div className="flex flex-col gap-1">
            {availableRowActions(quote.status).map((key) => {
              const meta = ACTION_META[key];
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
