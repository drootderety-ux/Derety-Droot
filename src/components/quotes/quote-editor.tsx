"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Plus, RefreshCw, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiClientError } from "@/lib/api-client";
import { downloadQuotePdf } from "@/lib/pdf-download";
import { useLocale } from "@/components/locale-provider";
import { initialAutosaveState, transitionAutosave as autosaveReducer, type AutosaveEvent, type AutosavePhase } from "@/lib/autosave";
import { clearLocalDraft, loadLocalDraft, saveDraftLocally } from "@/lib/quote-draft-backup";
import { calculateQuote, type QuoteTotals, type TaxMode } from "@/lib/quote-calc";
import {
  addDaysIso,
  buildPayload,
  nextItemKey,
  parseDollarsToMinorUnits,
  parsePercent,
  parseQuantity,
  shouldSaveBeforePublish,
  todayIso,
  toCalcInput,
  type EditorDocumentState,
  type EditorItem,
} from "@/lib/quote-form";
import type { CompanyProfileDto } from "@/lib/directory-types";
import { QuoteClientPicker } from "./quote-client-picker";
import { QuoteDocumentPreview, type DocumentItemView } from "./quote-document-preview";
import { QuoteItemRow } from "./quote-item-row";
import { ShareQuoteButton } from "./share-quote-button";

const MAX_ITEMS = 100;
const AUTOSAVE_DEBOUNCE_MS = 2000;

type SaveState = AutosavePhase;

interface EditorProfileView {
  companyName: string;
  legalName: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  logoUrl: string | null;
  brandColor: string;
  pageSize: "LETTER" | "A4";
  documentLocale: "en" | "ru";
  defaultTaxMode: TaxMode;
  defaultTaxRate: number;
  defaultTaxLabel: string;
  defaultNotes: string | null;
  defaultPaymentTerms: string | null;
  defaultValidityDays: number;
}

const FALLBACK_PROFILE: EditorProfileView = {
  companyName: "",
  legalName: null,
  address: null,
  phone: null,
  email: null,
  website: null,
  logoUrl: null,
  brandColor: "#4F46E5",
  pageSize: "LETTER",
  documentLocale: "en",
  defaultTaxMode: "EXCLUSIVE",
  defaultTaxRate: 0,
  defaultTaxLabel: "Sales tax",
  defaultNotes: null,
  defaultPaymentTerms: null,
  defaultValidityDays: 14,
};

function emptyItem(): EditorItem {
  return { key: nextItemKey(), name: "", unit: "", quantity: "1", unitPrice: "", discountPercent: "", taxRate: "", isSection: false };
}

function editorStateFromProfile(profile: EditorProfileView, today: string): EditorDocumentState {
  return {
    type: "QUOTE",
    title: "",
    client: null,
    issueDate: today,
    validUntil: addDaysIso(today, profile.defaultValidityDays),
    taxMode: profile.defaultTaxMode,
    taxRate: String(profile.defaultTaxRate),
    discountType: "NONE",
    discountValue: "",
    notes: profile.defaultNotes ?? "",
    paymentTerms: profile.defaultPaymentTerms ?? "",
    items: [emptyItem()],
  };
}

function editorStateFromQuote(
  quote: {
    type: string;
    title: string | null;
    clientId: string | null;
    issueDate: string;
    validUntil: string | null;
    taxMode: string;
    taxRate: number;
    discountType: string;
    discountValue: number;
    notes: string | null;
    paymentTerms: string | null;
    clientName?: string | null;
    items: {
      name: string;
      unit: string | null;
      quantity: number;
      unitPrice: number;
      discountPercent: number;
      taxRate: number | null;
      isSection: boolean;
    }[];
  },
  today: string
): EditorDocumentState {
  return {
    type: quote.type === "ESTIMATE" ? "ESTIMATE" : "QUOTE",
    title: quote.title ?? "",
    client: quote.clientId
      ? { id: quote.clientId, name: quote.clientName ?? "", email: null, phone: null }
      : null,
    issueDate: quote.issueDate.slice(0, 10) || today,
    validUntil: quote.validUntil ? quote.validUntil.slice(0, 10) : "",
    taxMode: quote.taxMode === "NONE" ? "NONE" : quote.taxMode === "INCLUSIVE" ? "INCLUSIVE" : "EXCLUSIVE",
    taxRate: String(quote.taxRate),
    discountType: quote.discountType === "PERCENT" ? "PERCENT" : quote.discountType === "FIXED" ? "FIXED" : "NONE",
    discountValue:
      quote.discountType === "PERCENT"
        ? String(quote.discountValue)
        : quote.discountType === "FIXED"
          ? (quote.discountValue / 100).toFixed(2)
          : "",
    notes: quote.notes ?? "",
    paymentTerms: quote.paymentTerms ?? "",
    items: quote.items.length
      ? quote.items.map((item) => ({
          key: nextItemKey(),
          name: item.name,
          unit: item.unit ?? "",
          quantity: String(item.quantity),
          unitPrice: (item.unitPrice / 100).toFixed(2),
          discountPercent: item.discountPercent === 0 ? "" : String(item.discountPercent),
          taxRate: item.taxRate === null ? "" : String(item.taxRate),
          isSection: item.isSection,
        }))
      : [emptyItem()],
  };
}

interface QuoteEditorProps {
  mode: "create" | "edit";
  quoteId?: string;
}

export function QuoteEditor({ mode, quoteId }: QuoteEditorProps) {
  const { t } = useLocale();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [profile, setProfile] = useState<EditorProfileView>(FALLBACK_PROFILE);
  const [watermark, setWatermark] = useState(true);
  const [doc, setDoc] = useState<EditorDocumentState | null>(null);
  const [savedQuoteId, setSavedQuoteId] = useState<string | null>(quoteId ?? null);
  const [savedNumber, setSavedNumber] = useState<string | null>(null);
  const [limitReached, setLimitReached] = useState(false);
  // Autosave is a small state machine (bug 3.3): a change landing while a
  // save is in flight re-queues the save on settle instead of showing "saved".
  const [autosave, dispatchAutosave] = useReducer(autosaveReducer, initialAutosaveState);
  const autosaveRef = useRef(autosave);
  autosaveRef.current = autosave;
  const saveState = autosave.phase;
  const docRef = useRef(doc);
  docRef.current = doc;
  /** A failed save left a local backup; the editor restored it this load. */
  const [draftRecovered, setDraftRecovered] = useState(false);

  /**
   * Initial doc load (bug 3.3): if a previous session crashed or a save
   * failed and left a local backup for this document, restore it over the
   * server copy — it is newer than what the server accepted.
   */
  function applyDocWithRecovery(serverState: EditorDocumentState, draftKey: string | null) {
    const backup = loadLocalDraft<EditorDocumentState>(draftKey);
    if (backup) {
      setDoc(backup.doc);
      setDraftRecovered(true);
      dispatchAutosave({ type: "change" });
    } else {
      setDoc(serverState);
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const today = todayIso();
        const data = await api.get<{
          profile: CompanyProfileDto | null;
          entitlements: { watermark: boolean };
        }>("/api/settings/company");
        if (cancelled) return;
        const view: EditorProfileView = data.profile
          ? {
              companyName: data.profile.companyName,
              legalName: data.profile.legalName,
              address: data.profile.address,
              phone: data.profile.phone,
              email: data.profile.email,
              website: data.profile.website,
              logoUrl: data.profile.logoUrl,
              brandColor: data.profile.brandColor,
              pageSize: data.profile.pageSize,
              documentLocale: data.profile.documentLocale,
              defaultTaxMode: data.profile.defaultTaxMode,
              defaultTaxRate: data.profile.defaultTaxRate,
              defaultTaxLabel: data.profile.defaultTaxLabel,
              defaultNotes: data.profile.defaultNotes,
              defaultPaymentTerms: data.profile.defaultPaymentTerms,
              defaultValidityDays: data.profile.defaultValidityDays,
            }
          : FALLBACK_PROFILE;
        setProfile(view);
        setWatermark(data.entitlements?.watermark ?? true);

        if (mode === "edit" && quoteId) {
          const quoteData = await api.get<{
            quote: {
              type: string;
              title: string | null;
              clientId: string | null;
              issueDate: string;
              validUntil: string | null;
              taxMode: string;
              taxRate: number;
              discountType: string;
              discountValue: number;
              notes: string | null;
              paymentTerms: string | null;
              status: string;
              clientSnapshot: { name?: string } | null;
              items: {
                name: string;
                unit: string | null;
                quantity: number;
                unitPrice: number;
                discountPercent: number;
                taxRate: number | null;
                isSection: boolean;
              }[];
            };
          }>(`/api/quotes/${quoteId}`);
          if (cancelled) return;
          const serverState = editorStateFromQuote(
            { ...quoteData.quote, clientName: quoteData.quote.clientSnapshot?.name ?? null },
            today
          );
          applyDocWithRecovery(serverState, quoteId);
        } else {
          applyDocWithRecovery(editorStateFromProfile(view, today), null);
        }
      } catch (error) {
        if (!cancelled) {
          setLoadError(error instanceof ApiClientError ? error.message : t.errors.generic);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [mode, quoteId, t.errors.generic]);

  const patchDoc = useCallback((patch: Partial<EditorDocumentState>) => {
    setDoc((prev) => (prev ? { ...prev, ...patch } : prev));
    setLimitReached(false);
    dispatchAutosave({ type: "change" });
  }, []);
  const totals: QuoteTotals = useMemo(() => {
    if (!doc) return { lineItems: [], subtotal: 0, discountTotal: 0, taxTotal: 0, total: 0, taxBreakdown: [] };
    const { items } = toCalcInput(doc);
    return calculateQuote({
      items,
      discountType: doc.discountType,
      discountValue:
        doc.discountType === "PERCENT"
          ? (parsePercent(doc.discountValue) ?? 0)
          : doc.discountType === "FIXED"
            ? (parseDollarsToMinorUnits(doc.discountValue) ?? 0)
            : 0,
      taxMode: doc.taxMode,
      taxRate: parsePercent(doc.taxRate) ?? 0,
    });
  }, [doc]);

  const canSave = useMemo(() => {
    if (!doc) return false;
    return doc.items.some(
      (item) => !item.isSection && item.name.trim() !== "" && (Number(item.quantity) > 0 || parseFloat(item.quantity.replace(",", ".")) > 0)
    );
  }, [doc]);

  // --- Autosave (FR-13, bug 3.3): 2s after the last change, retry on error,
  // guard on exit. A change that lands while a request is in flight flips
  // dirtyDuringFlight, so the machine re-enters "dirty" when the request
  // settles and the debounce effect schedules the follow-up save. ---
  const save = useCallback(async () => {
    const current = docRef.current;
    if (!current) return;
    const payload = buildPayload(current);
    if (!payload) return; // validation hint is shown next to the button
    dispatchAutosave({ type: "save-start" });
    try {
      if (savedQuoteId) {
        await api.patch(`/api/quotes/${savedQuoteId}`, payload);
      } else {
        const created = await api.post<{ quote: { id: string; number: string } }>("/api/quotes", payload);
        setSavedQuoteId(created.quote.id);
        setSavedNumber(created.quote.number);
        if (mode === "create") {
          // Keep the URL in sync so a refresh lands on the draft, not a new one.
          window.history.replaceState(null, "", `/quotes/${created.quote.id}/edit`);
        }
      }
      // The server copy is now authoritative — the local backup can go.
      clearLocalDraft(savedQuoteId);
      dispatchAutosave({ type: "save-success", at: Date.now() });
    } catch (error) {
      if (error instanceof ApiClientError && error.isPlanLimit) {
        setLimitReached(true);
        dispatchAutosave({ type: "reset" });
        return;
      }
      // Keep a local copy of the unsaved draft so the user can recover it
      // (bug 3.3) even if the tab dies before the retry succeeds.
      saveDraftLocally(savedQuoteId, current);
      dispatchAutosave({ type: "save-failed" });
    }
  }, [mode, savedQuoteId]);

  /**
   * QQ-004: the force-save behind Share and the PDF export. True only when
   * the server has confirmed the CURRENT state — a save that raced a further
   * edit (revision 3.3) or failed leaves dirty state and answers false, so
   * the caller never publishes a stale document.
   */
  const saveForPublish = useCallback(async (): Promise<boolean> => {
    // Anything that is not a server-confirmed save is saved first: dirty,
    // failed, in-flight (a racing edit — revision 3.3), or never saved.
    if (shouldSaveBeforePublish(saveStateRef.current)) {
      await save();
    }
    // Re-check AFTER the awaited save: docRef holds what the user sees now.
    return docRef.current !== null && saveStateRef.current === "saved";
  }, [save]);

  /**
   * QQ-004 item 8: the editor's own PDF export obeys the same force-save
   * gate — the rendered print view must show the user's current numbers,
   * never the last autosave. Disabled while a render is in flight.
   */
  const handleEditorPdf = useCallback(async () => {
    setPublishingPdf(true);
    try {
      if (savedQuoteId && (await saveForPublish())) {
        await downloadQuotePdf(savedQuoteId);
      }
    } catch {
      // downloadQuotePdf throws typed errors; the save indicator + a no-op
      // button state are the feedback channel here.
      setSaveState("error");
    } finally {
      setPublishingPdf(false);
    }
  }, [saveForPublish, savedQuoteId]);

  /** QQ-006: the dialog's mark-as-sent updates the editor's status badge. */
  const onDocumentChanged = useCallback(() => {
    setDocStatus("SENT");
  }, []);

  useEffect(() => {
    if (!doc || saveState !== "dirty") return;
    const timer = setTimeout(() => {
      void save();
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [doc, saveState, save]);

  useEffect(() => {
    if (saveState !== "dirty" && saveState !== "saving") return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [saveState]);

  // --- Item mutations ---
  function updateItem(key: string, patch: Partial<Omit<EditorItem, "key">>) {
    if (!doc) return;
    patchDoc({ items: doc.items.map((item) => (item.key === key ? { ...item, ...patch } : item)) });
  }

  function addItem() {
    if (!doc) return;
    if (doc.items.length >= MAX_ITEMS) return;
    patchDoc({ items: [...doc.items, emptyItem()] });
  }

  function addSection() {
    if (!doc) return;
    if (doc.items.length >= MAX_ITEMS) return;
    patchDoc({ items: [...doc.items, { ...emptyItem(), isSection: true, quantity: "0", unitPrice: "" }] });
  }

  function removeItem(key: string) {
    if (!doc) return;
    patchDoc({ items: doc.items.filter((item) => item.key !== key) });
  }

  function moveItem(key: string, direction: -1 | 1) {
    if (!doc) return;
    const index = doc.items.findIndex((item) => item.key === key);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= doc.items.length) return;
    const items = [...doc.items];
    [items[index], items[target]] = [items[target], items[index]];
    patchDoc({ items });
  }

  // --- Preview data ---
  const previewItems: DocumentItemView[] = useMemo(() => {
    if (!doc) return [];
    return doc.items.map((item, index) => ({
      name: item.isSection ? item.name || t.quotes.sectionTitle : item.name || "—",
      unit: item.isSection ? null : item.unit.trim() || null,
      quantity: item.isSection ? 0 : Number(item.quantity.replace(",", ".")) || 0,
      unitPrice: item.isSection ? 0 : parseDollarsToMinorUnits(item.unitPrice) ?? 0,
      lineTotal: totals.lineItems[index]?.lineTotal ?? 0,
      isSection: item.isSection,
    }));
  }, [doc, totals.lineItems, t.quotes.sectionTitle]);

  if (loading) {
    return (
      <div className="space-y-4" aria-hidden>
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (loadError || !doc) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 p-6">
          <p className="text-sm text-destructive">{loadError ?? t.errors.generic}</p>
          <Button variant="outline" className="h-11" onClick={() => router.refresh()}>
            <RefreshCw className="h-4 w-4" aria-hidden /> {t.common.retry}
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (limitReached) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
          <p className="font-medium">{t.quotes.limitReachedTitle}</p>
          <p className="max-w-md text-sm text-muted-foreground">{t.quotes.limitReachedBody}</p>
          <Button className="h-11" onClick={() => router.push("/pricing")}>
            {t.errors.planLimit}
          </Button>
          <Link href="/dashboard" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
            Back to dashboard
          </Link>
        </CardContent>
      </Card>
    );
  }

  const taxModeHidden = doc.taxMode === "NONE";

  return (
    <div className="space-y-4">
      {/* Top bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{mode === "edit" ? t.quotes.editTitle : t.quotes.newTitle}</h1>
          {savedNumber ? <p className="text-sm text-muted-foreground">#{savedNumber}</p> : null}
        </div>
        <div className="flex items-center gap-3">
          <SaveStatusIndicator state={saveState} lastSavedAt={autosave.lastSavedAt} />
          {savedQuoteId ? <ShareQuoteButton quoteId={savedQuoteId} /> : null}
          <SaveStatusIndicator state={saveState} />
          {savedQuoteId ? (
            <ShareQuoteButton
              quoteId={savedQuoteId}
              status={docStatus}
              onBeforeShare={saveForPublish}
              onDocumentChanged={onDocumentChanged}
            />
          ) : null}
          <Button
            variant="outline"
            className="h-11"
            disabled={publishingPdf}
            aria-busy={publishingPdf}
            onClick={() => void handleEditorPdf()}
          >
            <Download className="h-4 w-4" aria-hidden /> {publishingPdf ? t.common.loading : t.quotes.pdfExport}
          </Button>
          <Button className="h-11" disabled={!canSave || saveState === "saving"} onClick={() => void save()}>
            {t.quotes.saveDraft}
          </Button>
        </div>
      </div>
      {!canSave ? <p className="text-sm text-amber-600">{t.quotes.needItemHint}</p> : null}
      {draftRecovered ? (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <span>{t.quotes.draftRecovered}</span>
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            onClick={() => {
              // The user accepts the recovered copy — it becomes the doc and
              // autosaves from here; the backup is cleared once it reaches the server.
              setDraftRecovered(false);
            }}
          >
            {t.common.ok}
          </Button>
        </div>
      ) : null}

      {/* Mobile editor/preview switch (ТЗ §6.4) */}
      <MobilePreviewTabs
        editor={
          <EditorForm
            doc={doc}
            profile={profile}
            totals={totals}
            taxModeHidden={taxModeHidden}
            patchDoc={patchDoc}
            updateItem={updateItem}
            addItem={addItem}
            addSection={addSection}
            removeItem={removeItem}
            moveItem={moveItem}
          />
        }
        preview={<PreviewPane doc={doc} profile={profile} totals={totals} items={previewItems} watermark={watermark} number={savedNumber} />}
      />
    </div>
  );
}

function SaveStatusIndicator({ state, lastSavedAt }: { state: SaveState; lastSavedAt: number | null }) {
  const { t } = useLocale();
  const label =
    state === "saving"
      ? t.quotes.savingState
      : state === "saved"
        ? t.quotes.savedState
        : state === "error"
          ? t.quotes.saveFailedState
          : state === "dirty"
            ? t.quotes.unsavedState
            : null;
  if (!label) return null;
  return (
    <span
      className={`text-sm ${state === "error" ? "text-destructive" : "text-muted-foreground"}`}
      role="status"
      aria-live="polite"
    >
      {label}
      {state === "saved" && lastSavedAt ? (
        <span className="ml-1">{t.quotes.lastSavedAt(new Date(lastSavedAt).toLocaleTimeString())}</span>
      ) : null}
    </span>
  );
}

interface EditorFormProps {
  doc: EditorDocumentState;
  profile: EditorProfileView;
  totals: QuoteTotals;
  taxModeHidden: boolean;
  patchDoc: (patch: Partial<EditorDocumentState>) => void;
  updateItem: (key: string, patch: Partial<Omit<EditorItem, "key">>) => void;
  addItem: () => void;
  addSection: () => void;
  removeItem: (key: string) => void;
  moveItem: (key: string, direction: -1 | 1) => void;
}

function EditorForm({
  doc,
  profile,
  totals,
  taxModeHidden,
  patchDoc,
  updateItem,
  addItem,
  addSection,
  removeItem,
  moveItem,
}: EditorFormProps) {
  const { t } = useLocale();
  const discountInputLabel =
    doc.discountType === "PERCENT" ? t.quotes.discountPercentLabel : doc.discountType === "FIXED" ? t.quotes.discountFixedLabel : "";

  return (
    <div className="space-y-4">
      {/* 1. Header */}
      <Card>
        <CardContent className="grid gap-4 p-4 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="quote-type">{t.quotes.type}</Label>
            <select
              id="quote-type"
              value={doc.type}
              onChange={(event) => patchDoc({ type: event.target.value as EditorDocumentState["type"] })}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="QUOTE">{t.quotes.typeQuote}</option>
              <option value="ESTIMATE">{t.quotes.typeEstimate}</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="quote-title">{t.quotes.title}</Label>
            <Input
              id="quote-title"
              value={doc.title}
              onChange={(event) => patchDoc({ title: event.target.value })}
              placeholder={t.quotes.titlePlaceholder}
              maxLength={200}
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label>{t.quotes.client}</Label>
            <QuoteClientPicker selected={doc.client} onSelect={(client) => patchDoc({ client })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="quote-issue-date">{t.quotes.issueDate}</Label>
            <Input
              id="quote-issue-date"
              type="date"
              value={doc.issueDate}
              onChange={(event) => patchDoc({ issueDate: event.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="quote-valid-until">{t.quotes.validUntil}</Label>
            <Input
              id="quote-valid-until"
              type="date"
              value={doc.validUntil}
              onChange={(event) => patchDoc({ validUntil: event.target.value })}
            />
            <div className="flex gap-1">
              {[7, 14, 30].map((days) => (
                <Button
                  key={days}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8"
                  onClick={() => patchDoc({ validUntil: addDaysIso(doc.issueDate, days) })}
                >
                  {t.quotes.validityDays(days)}
                </Button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 2. Items */}
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex items-center justify-between">
            <p className="font-medium">{t.quotes.items}</p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" className="h-9" onClick={addSection}>
                {t.quotes.addSection}
              </Button>
              <Button variant="outline" size="sm" className="h-9" onClick={addItem} disabled={doc.items.length >= 100}>
                <Plus className="h-4 w-4" aria-hidden /> {t.quotes.addItem}
              </Button>
            </div>
          </div>

          {doc.items.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t.quotes.noItems}</p>
          ) : (
            <div className="space-y-2 md:space-y-1">
              {doc.items.map((item, index) => (
                <QuoteItemRow
                  key={item.key}
                  item={item}
                  taxMode={doc.taxMode}
                  lineTotal={totals.lineItems[index]?.lineTotal ?? 0}
                  canMoveUp={index > 0}
                  canMoveDown={index < doc.items.length - 1}
                  onChange={(patch) => updateItem(item.key, patch)}
                  onMoveUp={() => moveItem(item.key, -1)}
                  onMoveDown={() => moveItem(item.key, 1)}
                  onRemove={() => removeItem(item.key)}
                />
              ))}
            </div>
          )}

          {/* Footer totals — same numbers the preview shows */}
          <div className="space-y-1 border-t border-border pt-3 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">{t.quotes.subtotal}</span>
              <span className="tabular-nums">{(totals.subtotal / 100).toFixed(2)}</span>
            </div>
            {totals.discountTotal > 0 ? (
              <div className="flex justify-between text-muted-foreground">
                <span>{t.quotes.discountRow}</span>
                <span className="tabular-nums">−{(totals.discountTotal / 100).toFixed(2)}</span>
              </div>
            ) : null}
            {totals.taxBreakdown.map((group) => (
              <div key={group.rate} className="flex justify-between">
                <span className="text-muted-foreground">{t.quotes.taxPerRate(group.rate, group.tax)}</span>
                <span className="tabular-nums">{(group.tax / 100).toFixed(2)}</span>
              </div>
            ))}
            <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
              <span>{t.quotes.totalRow}</span>
              <span className="tabular-nums">{(totals.total / 100).toFixed(2)}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 3. Document discount + tax */}
      <Card>
        <CardContent className="grid gap-4 p-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="quote-discount-type">{t.quotes.discountLabel}</Label>
            <select
              id="quote-discount-type"
              value={doc.discountType}
              onChange={(event) =>
                patchDoc({ discountType: event.target.value as EditorDocumentState["discountType"], discountValue: "" })
              }
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="NONE">{t.quotes.discountNone}</option>
              <option value="PERCENT">{t.quotes.discountPercentLabel}</option>
              <option value="FIXED">{t.quotes.discountFixedLabel}</option>
            </select>
            {discountInputLabel ? (
              <div className="space-y-1">
                <Label htmlFor="quote-discount-value">{discountInputLabel}</Label>
                <Input
                  id="quote-discount-value"
                  value={doc.discountValue}
                  onChange={(event) => patchDoc({ discountValue: event.target.value })}
                  inputMode="decimal"
                />
              </div>
            ) : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="quote-tax-mode">{t.quotes.taxModeLabel}</Label>
            <select
              id="quote-tax-mode"
              value={doc.taxMode}
              onChange={(event) => patchDoc({ taxMode: event.target.value as TaxMode })}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="NONE">{t.quotes.taxNone}</option>
              <option value="EXCLUSIVE">{t.quotes.taxExclusive}</option>
              <option value="INCLUSIVE">{t.quotes.taxInclusive}</option>
            </select>
            {taxModeHidden ? null : (
              <div className="space-y-1">
                <Label htmlFor="quote-tax-rate">{t.quotes.taxRateLabel}</Label>
                <Input
                  id="quote-tax-rate"
                  value={doc.taxRate}
                  onChange={(event) => patchDoc({ taxRate: event.target.value })}
                  inputMode="decimal"
                />
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* 4. Notes & payment terms */}
      <Card>
        <CardContent className="grid gap-4 p-4 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="quote-notes">{t.quotes.notes}</Label>
            <Textarea
              id="quote-notes"
              value={doc.notes}
              onChange={(event) => patchDoc({ notes: event.target.value.slice(0, 3000) })}
              placeholder={t.quotes.notesPlaceholder}
              rows={4}
            />
            <p className="text-xs text-muted-foreground">{doc.notes.length}/3000</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="quote-payment-terms">{t.quotes.paymentTerms}</Label>
            <Textarea
              id="quote-payment-terms"
              value={doc.paymentTerms}
              onChange={(event) => patchDoc({ paymentTerms: event.target.value.slice(0, 2000) })}
              rows={4}
            />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function PreviewPane({
  doc,
  profile,
  totals,
  items,
  watermark,
  number,
}: {
  doc: EditorDocumentState;
  profile: EditorProfileView;
  totals: QuoteTotals;
  items: DocumentItemView[];
  watermark: boolean;
  number: string | null;
}) {
  return (
    <QuoteDocumentPreview
      company={{
        companyName: profile.companyName,
        legalName: profile.legalName,
        address: profile.address,
        phone: profile.phone,
        email: profile.email,
        website: profile.website,
        logoUrl: profile.logoUrl,
        brandColor: profile.brandColor,
        pageSize: profile.pageSize,
      }}
      client={doc.client}
      documentType={doc.type}
      number={number}
      title={doc.title || null}
      issueDate={doc.issueDate}
      validUntil={doc.validUntil || null}
      currency="USD"
      taxMode={doc.taxMode}
      taxLabel={profile.defaultTaxLabel}
      discountType={doc.discountType}
      discountValue={
        doc.discountType === "PERCENT"
          ? (parsePercent(doc.discountValue) ?? 0)
          : doc.discountType === "FIXED"
            ? (parseDollarsToMinorUnits(doc.discountValue) ?? 0) / 100
            : 0
      }
      notes={doc.notes || null}
      paymentTerms={doc.paymentTerms || null}
      items={items}
      totals={totals}
      watermark={watermark}
      locale={profile.documentLocale}
    />
  );
}

function MobilePreviewTabs({ editor, preview }: { editor: React.ReactNode; preview: React.ReactNode }) {
  const { t } = useLocale();
  const [tab, setTab] = useState<"editor" | "preview">("editor");

  return (
    <div>
      {/* Tab switcher below lg; desktop shows both columns */}
      <div className="mb-3 grid grid-cols-2 gap-2 lg:hidden" role="tablist">
        {(["editor", "preview"] as const).map((value) => (
          <Button
            key={value}
            variant={tab === value ? "default" : "outline"}
            className="h-11"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
          >
            {value === "editor" ? t.quotes.editorTab : t.quotes.previewTab}
          </Button>
        ))}
      </div>

      <div className={tab === "editor" ? "" : "hidden lg:block"}>
        <div className="lg:grid lg:grid-cols-2 lg:gap-6">
          <div className={tab === "editor" ? "" : "hidden lg:block"}>{editor}</div>
          <div className={`mt-4 lg:mt-0 ${tab === "preview" ? "" : "hidden lg:block"}`}>
            <div className="lg:sticky lg:top-6">{preview}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
