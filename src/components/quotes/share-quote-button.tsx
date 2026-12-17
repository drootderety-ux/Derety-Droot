"use client";

import { useCallback, useState } from "react";
import { Check, Copy, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, ApiClientError } from "@/lib/api-client";
import { useLocale } from "@/components/locale-provider";

/**
 * Share-link control (ТЗ §4.4): publishing asks for a confirmation first
 * (QQ-006 item 3 — publishing makes the document client-visible), then POSTs
 * the share endpoint and shows the public URL with one-click copy. Sharing is
 * idempotent — the server keeps the issued token, so the link never changes
 * and repeated dialog opens never fabricate SENT events (QQ-006 item 7).
 *
 * QQ-006: sharing is not sending — a DRAFT stays DRAFT. The dialog offers the
 * explicit "Mark as sent" action, the only client path that moves DRAFT →
 * SENT (the server route /api/quotes/[quoteId]/send).
 *
 * QQ-004: `beforeShare` lets the editor force-save pending changes first —
 * the client must never receive a stale document; publish aborts if the save
 * fails. Buttons disable while a network call is in flight (item 7).
 *
 * Split into a hook + dialog so the dashboard rows and the document card can
 * trigger the same flow from a menu item instead of a dedicated button.
 */

interface ShareResponse {
  publicToken: string;
  shareUrl: string;
  status: string;
}

export interface ShareQuoteOptions {
  /** The link is already live — the dialog skips the publish confirmation. */
  publicEnabled?: boolean;
  /** Known server status (DRAFT/SENT/…), so the dialog starts honest. */
  status?: string | null;
  /** QQ-004: force-save pending changes; resolve false to abort the share. */
  beforeShare?: () => Promise<boolean>;
  /** Called after the document's status actually changed (mark as sent). */
  onDocumentChanged?: () => void;
}

export interface ShareQuoteState {
  open: boolean;
  shareUrl: string | null;
  /** share() in flight — force-save or opening the dialog. */
  loading: boolean;
  /** The publish POST is in flight (confirm button spins). */
  publishing: boolean;
  /** The publish-confirmation step is showing (link not live yet). */
  confirming: boolean;
  published: boolean;
  /** The document was marked as sent through this dialog. */
  sent: boolean;
  /** Current server status, refreshed by the dialog's own actions. */
  status: string | null;
  error: string | null;
  share: () => Promise<void>;
  confirmPublish: () => Promise<void>;
  markAsSent: () => Promise<void>;
  setOpen: (open: boolean) => void;
}

export function useShareQuote(quoteId: string, options: ShareQuoteOptions = {}): ShareQuoteState {
  const { t } = useLocale();
  // Destructured once: the callbacks below depend on the primitive fields,
  // not on the options object identity (react-hooks/exhaustive-deps).
  const { publicEnabled, status: knownStatus, beforeShare, onDocumentChanged } = options;
  const [open, setOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [published, setPublished] = useState(publicEnabled ?? false);
  const [sent, setSent] = useState(false);
  const [status, setStatus] = useState<string | null>(knownStatus ?? null);
  const [error, setError] = useState<string | null>(null);

  const share = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // QQ-004: pending changes reach the server before anything client-facing
      // happens — the publish confirmation only appears after a clean save.
      if (beforeShare && !(await beforeShare())) {
        return; // save failed; the editor surfaces the save error
      }
      if (published) {
        setConfirming(false);
      } else {
        // QQ-006 item 3: ask before the link goes live.
        setConfirming(true);
      }
      setOpen(true);
    } finally {
      setLoading(false);
    }
  }, [beforeShare, published]);

  const confirmPublish = useCallback(async () => {
    setPublishing(true);
    setError(null);
    try {
      const result = await api.post<ShareResponse>(`/api/quotes/${quoteId}/share`, {});
      setShareUrl(result.shareUrl);
      setStatus(result.status);
      setPublished(true);
      setConfirming(false);
    } catch (cause) {
      setError(cause instanceof ApiClientError ? cause.message : t.errors.generic);
    } finally {
      setPublishing(false);
    }
  }, [quoteId, t.errors.generic]);

  const markAsSent = useCallback(async () => {
    setPublishing(true);
    setError(null);
    try {
      const result = await api.post<{ status: string }>(`/api/quotes/${quoteId}/send`, {});
      setStatus(result.status);
      setSent(true);
      onDocumentChanged?.();
    } catch (cause) {
      setError(cause instanceof ApiClientError ? cause.message : t.errors.generic);
    } finally {
      setPublishing(false);
    }
  }, [quoteId, onDocumentChanged, t.errors.generic]);

  return {
    open,
    shareUrl,
    loading,
    publishing,
    confirming,
    published,
    sent,
    status,
    error,
    share,
    confirmPublish,
    markAsSent,
    setOpen,
  };
}

export function ShareQuoteDialog({ state }: { state: ShareQuoteState }) {
  const { t } = useLocale();
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!state.shareUrl) return;
    await navigator.clipboard.writeText(state.shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const canMarkSent = state.status === "DRAFT";

  return (
    <Dialog open={state.open} onOpenChange={state.setOpen}>
      <DialogContent className="sm:max-w-lg">
        {state.confirming ? (
          <>
            <DialogHeader>
              <DialogTitle>{t.quotes.publishConfirmTitle}</DialogTitle>
              <DialogDescription>{t.quotes.publishConfirmBody}</DialogDescription>
            </DialogHeader>
            {state.error ? (
              <p className="text-sm text-destructive" role="alert">
                {state.error}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button variant="outline" className="h-11" onClick={() => state.setOpen(false)}>
                {t.common.cancel}
              </Button>
              <Button className="h-11" disabled={state.publishing} aria-busy={state.publishing} onClick={() => void state.confirmPublish()}>
                {state.publishing ? t.common.loading : t.quotes.publish}
              </Button>
            </div>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t.quotes.shareTitle}</DialogTitle>
              <DialogDescription>{t.quotes.shareHint}</DialogDescription>
            </DialogHeader>
            <div className="flex gap-2">
              <Input
                readOnly
                value={state.shareUrl ?? ""}
                aria-label={t.quotes.shareTitle}
                onFocus={(event) => event.target.select()}
              />
              <Button variant="outline" className="shrink-0" onClick={() => void copy()}>
                {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
                {copied ? t.quotes.copied : t.quotes.copy}
              </Button>
            </div>
            {canMarkSent && !state.sent ? (
              <div className="flex justify-end">
                <Button variant="outline" className="h-11" disabled={state.publishing} aria-busy={state.publishing} onClick={() => void state.markAsSent()}>
                  {state.publishing ? t.common.loading : t.quotes.markAsSent}
                </Button>
              </div>
            ) : null}
            {state.sent ? (
              <p className="text-sm text-muted-foreground" role="status">
                {t.quotes.markedAsSent}
              </p>
            ) : null}
            {state.error ? (
              <p className="text-sm text-destructive" role="alert">
                {state.error}
              </p>
            ) : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function ShareQuoteButton({
  quoteId,
  publicEnabled,
  status,
  onBeforeShare,
  onDocumentChanged,
}: {
  quoteId: string;
  publicEnabled?: boolean;
  status?: string | null;
  onBeforeShare?: () => Promise<boolean>;
  onDocumentChanged?: () => void;
}) {
  const { t } = useLocale();
  const share = useShareQuote(quoteId, { publicEnabled, status, beforeShare: onBeforeShare, onDocumentChanged });
  return (
    <>
      <Button
        variant="outline"
        className="h-11"
        disabled={share.loading}
        aria-busy={share.loading}
        onClick={() => void share.share()}
      >
        <Link2 className="h-4 w-4" aria-hidden /> {share.loading ? t.common.loading : t.quotes.share}
      </Button>
      <ShareQuoteDialog state={share} />
    </>
  );
}
