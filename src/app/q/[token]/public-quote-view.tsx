"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { getDocumentStrings } from "@/lib/i18n/document";
import type { QuoteDocumentProps } from "@/components/quotes/quote-document";
import { QuoteDocumentPreview } from "@/components/quotes/quote-document-preview";

/**
 * Client shell for the public page: pings the session-scoped view counter
 * once, renders the same QuoteDocument as everywhere else, and hosts the
 * one-time approve/reject decision form. Status changes after a decision are
 * applied locally (the server enforces idempotency regardless).
 */

type QuoteStatus = "DRAFT" | "SENT" | "APPROVED" | "REJECTED";

interface DecisionState {
  status: QuoteStatus;
  decidedAt: string | null;
  decisionByName: string | null;
  decisionComment: string | null;
}

interface PublicQuoteViewProps {
  token: string;
  document: QuoteDocumentProps;
  initialStatus: string;
  initialDecidedAt: string | null;
  initialDecisionByName: string | null;
  initialDecisionComment: string | null;
  /** Server-side expiry (owner review item 3): expired documents show no buttons. */
  initialExpired: boolean;
}

export function PublicQuoteView({ token, document, initialStatus, initialDecidedAt, initialDecisionByName, initialDecisionComment, initialExpired }: PublicQuoteViewProps) {
  const t = getDocumentStrings(document.locale);
  const [decision, setDecision] = useState<DecisionState | null>(
    // QQ-006: a published DRAFT (Ready) is view-only — the decision form and
    // the decided card appear only for a really SENT document.
    initialStatus === "SENT"
      ? null
      : initialStatus === "DRAFT"
        ? null
        : {
            status: initialStatus === "REJECTED" ? "REJECTED" : "APPROVED",
            decidedAt: initialDecidedAt,
            decisionByName: initialDecisionByName,
            decisionComment: initialDecisionComment,
          }
  );
  const [name, setName] = useState("");
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState<"APPROVED" | "REJECTED" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(initialExpired);
  const viewedRef = useRef(false);

  // Session-scoped view counter: the server's cookie decides whether this
  // session has already been counted, so a strict once-per-mount ping is enough.
  useEffect(() => {
    if (viewedRef.current) return;
    viewedRef.current = true;
    void fetch(`/api/public/${token}/view`, { method: "POST" }).catch(() => {
      // Counting is best-effort; the document still renders.
    });
  }, [token]);

  async function submit(decisionKind: "APPROVED" | "REJECTED") {
    setSubmitting(decisionKind);
    setError(null);
    try {
      const response = await fetch(`/api/public/${token}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: decisionKind, decisionByName: name, decisionComment: comment }),
      });
      const body = (await response.json().catch(() => null)) as
        | { status: string; decidedAt: string; decisionByName: string | null; decisionComment: string | null; error?: { code: string; message: string } }
        | null;
      if (!response.ok) {
        if (body?.error?.code === "DECISION_NAME_REQUIRED") {
          setError(t.decisionErrorNameRequired);
        } else if (body?.error?.code === "DOCUMENT_EXPIRED") {
          // The server refused the decision — reflect the expired state.
          setExpired(true);
        } else {
          setError(t.decisionErrorGeneric);
        }
        return;
      }
      setDecision({
        status: body!.status === "REJECTED" ? "REJECTED" : "APPROVED",
        decidedAt: body!.decidedAt,
        decisionByName: body!.decisionByName,
        decisionComment: body!.decisionComment,
      });
    } catch {
      setError(t.decisionErrorGeneric);
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <div className="mb-6 text-sm text-muted-foreground" role="status">
        {decision
          ? decision.status === "APPROVED"
            ? t.statusApproved
            : t.statusRejected
          : initialStatus === "DRAFT"
            ? t.statusReady
            : t.statusSent}
      </div>

      <QuoteDocumentPreview {...document} />

      <div className="mt-8">
        {decision ? (
          <Card>
            <CardContent className="p-4">
              <p className="font-medium">{t.decidedTitle}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {decision.decisionByName ? t.decidedBy(decision.decisionByName) : t.decidedNoName}
                {decision.decidedAt ? ` · ${formatDecisionDate(decision.decidedAt, document.locale === "ru" ? "ru-RU" : "en-US")}` : ""}
              </p>
              {decision.decisionComment ? <p className="mt-2 text-sm">{decision.decisionComment}</p> : null}
            </CardContent>
          </Card>
        ) : expired ? (
          // Owner review item 3: expired documents show the expired state
          // instead of the decision buttons (server enforces it regardless).
          <Card>
            <CardContent className="p-4">
              <p className="font-medium">{t.expiredTitle}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t.expiredHint}</p>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="grid gap-4 p-4 sm:grid-cols-2">
              <p className="text-sm text-muted-foreground sm:col-span-2">{t.approveHint}</p>
              <div className="space-y-1">
                <Label htmlFor="decision-name">{t.decisionName}</Label>
                <Input
                  id="decision-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t.decisionNamePlaceholder}
                  maxLength={200}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="decision-comment">{t.decisionComment}</Label>
                <Textarea
                  id="decision-comment"
                  value={comment}
                  onChange={(event) => setComment(event.target.value.slice(0, 2000))}
                  placeholder={t.decisionCommentPlaceholder}
                  rows={2}
                />
              </div>
              {error ? (
                <p className="text-sm text-destructive sm:col-span-2" role="alert">
                  {error}
                </p>
              ) : null}
              <div className="flex gap-2 sm:col-span-2">
                <Button className="h-11 flex-1" disabled={submitting !== null} onClick={() => void submit("APPROVED")}>
                  {t.approve}
                </Button>
                <Button variant="outline" className="h-11 flex-1" disabled={submitting !== null} onClick={() => void submit("REJECTED")}>
                  {t.reject}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </main>
  );
}

function formatDecisionDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(locale, { year: "numeric", month: "long", day: "numeric" });
}
