"use client";

import { useCallback, useState } from "react";
import { Check, Copy, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, ApiClientError } from "@/lib/api-client";
import { en } from "@/lib/i18n/en";

/**
 * Share-link control (ТЗ §4.4): POSTs the share endpoint, then shows the
 * public URL with one-click copy. Re-sharing is safe — the server keeps the
 * issued token, so the link never changes.
 *
 * Split into a hook + dialog so the dashboard rows and the document card can
 * trigger the same flow from a menu item instead of a dedicated button.
 */

interface ShareResponse {
  publicToken: string;
  shareUrl: string;
  status: string;
}

export interface ShareQuoteState {
  open: boolean;
  shareUrl: string | null;
  loading: boolean;
  error: string | null;
  share: () => Promise<void>;
  setOpen: (open: boolean) => void;
}

export function useShareQuote(quoteId: string): ShareQuoteState {
  const [open, setOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const share = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.post<ShareResponse>(`/api/quotes/${quoteId}/share`, {});
      setShareUrl(result.shareUrl);
      setOpen(true);
    } catch (cause) {
      setError(cause instanceof ApiClientError ? cause.message : en.errors.generic);
      setOpen(true);
    } finally {
      setLoading(false);
    }
  }, [quoteId]);

  return { open, shareUrl, loading, error, share, setOpen };
}

export function ShareQuoteDialog({ state }: { state: ShareQuoteState }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!state.shareUrl) return;
    await navigator.clipboard.writeText(state.shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <Dialog open={state.open} onOpenChange={state.setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{en.quotes.shareTitle}</DialogTitle>
          <DialogDescription>{en.quotes.shareHint}</DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <Input
            readOnly
            value={state.shareUrl ?? ""}
            aria-label={en.quotes.shareTitle}
            onFocus={(event) => event.target.select()}
          />
          <Button variant="outline" className="shrink-0" onClick={() => void copy()}>
            {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
            {copied ? en.quotes.copied : en.quotes.copy}
          </Button>
        </div>
        {state.error ? (
          <p className="text-sm text-destructive" role="alert">
            {state.error}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export function ShareQuoteButton({ quoteId }: { quoteId: string }) {
  const share = useShareQuote(quoteId);
  return (
    <>
      <Button variant="outline" className="h-11" disabled={share.loading} onClick={() => void share.share()}>
        <Link2 className="h-4 w-4" aria-hidden /> {en.quotes.share}
      </Button>
      <ShareQuoteDialog state={share} />
    </>
  );
}
