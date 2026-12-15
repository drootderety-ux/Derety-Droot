"use client";

import { useState } from "react";
import { Link2, Copy, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, ApiClientError } from "@/lib/api-client";
import { en } from "@/lib/i18n/en";

/**
 * Share-link control for the constructor: POSTs the share endpoint, then shows
 * the public URL with one-click copy. Re-sharing is safe — the server keeps
 * the issued token, so the link never changes.
 */

interface ShareResponse {
  publicToken: string;
  shareUrl: string;
  status: string;
}

export function ShareQuoteButton({ quoteId }: { quoteId: string }) {
  const [open, setOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function share() {
    setLoading(true);
    setError(null);
    try {
      const result = await api.post<ShareResponse>(`/api/quotes/${quoteId}/share`, {});
      setShareUrl(result.shareUrl);
      setOpen(true);
    } catch (cause) {
      setError(cause instanceof ApiClientError ? cause.message : en.errors.generic);
    } finally {
      setLoading(false);
    }
  }

  async function copy() {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <>
      <Button variant="outline" className="h-11" disabled={loading} onClick={() => void share()}>
        <Link2 className="h-4 w-4" aria-hidden /> {en.quotes.share}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{en.quotes.shareTitle}</DialogTitle>
            <DialogDescription>{en.quotes.shareHint}</DialogDescription>
          </DialogHeader>
          <div className="flex gap-2">
            <Input readOnly value={shareUrl ?? ""} aria-label={en.quotes.shareTitle} onFocus={(event) => event.target.select()} />
            <Button variant="outline" className="shrink-0" onClick={() => void copy()}>
              {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
              {copied ? en.quotes.copied : en.quotes.copy}
            </Button>
          </div>
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
