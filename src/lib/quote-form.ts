/**
 * Form-level types and pure parsers for the quote constructor. Keeps the
 * editor component free of parsing glue and lets the API rely on the same
 * payload shape the UI builds.
 */

import type { DocumentDiscountType, QuoteLineInput, TaxMode } from "@/lib/quote-calc";

export interface EditorItem {
  key: string;
  name: string;
  unit: string;
  /** Raw text inputs, parsed on demand. */
  quantity: string;
  unitPrice: string; // dollars
  discountPercent: string;
  /** "" → inherit the document rate. */
  taxRate: string;
  isSection: boolean;
}

export interface EditorClient {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
}

export interface EditorDocumentState {
  type: "QUOTE" | "ESTIMATE";
  title: string;
  client: EditorClient | null;
  issueDate: string; // YYYY-MM-DD
  validUntil: string; // YYYY-MM-DD or ""
  taxMode: TaxMode;
  taxRate: string;
  discountType: DocumentDiscountType;
  discountValue: string;
  notes: string;
  paymentTerms: string;
  items: EditorItem[];
}

let itemKeyCounter = 0;

/** Stable React key for editor rows (survives reordering). */
export function nextItemKey(): string {
  itemKeyCounter += 1;
  return `item-${itemKeyCounter}`;
}

/** Parses a decimal quantity with up to 3 places; returns null when invalid. */
export function parseQuantity(value: string): number | null {
  const trimmed = value.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,3})?$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** Parses a dollar amount into minor units (cents), rounded to the cent; null when invalid. */
export function parseDollarsToMinorUnits(value: string): number | null {
  const trimmed = value.trim().replace(/[$,\s]/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : null;
}

/** Parses a percent value (0-100, up to 4 decimals — e.g. 8.875% US tax); null when invalid. */
export function parsePercent(value: string): number | null {
  const trimmed = value.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,4})?$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return parsed >= 0 && parsed <= 100 ? parsed : null;
}

function parseTaxRate(value: string): number | null {
  if (value.trim() === "") return null;
  return parsePercent(value);
}

/**
 * Builds the calculation input from form state. Rows that are blank in both
 * name and price are skipped (ТЗ §6.4: empty rows are ignored on save);
 * invalid rows surface through validation, not through silent coercion.
 */
export function toCalcInput(state: EditorDocumentState): {
  items: QuoteLineInput[];
} {
  const items: QuoteLineInput[] = [];
  for (const item of state.items) {
    const isBlank = item.name.trim() === "" && parseDollarsToMinorUnits(item.unitPrice) === 0;
    if (isBlank) continue;
    items.push({
      quantity: item.isSection ? 0 : (parseQuantity(item.quantity) ?? 0),
      unitPrice: item.isSection ? 0 : (parseDollarsToMinorUnits(item.unitPrice) ?? 0),
      discountPercent: item.isSection ? 0 : (parsePercent(item.discountPercent) ?? 0),
      taxRate: item.isSection ? null : parseTaxRate(item.taxRate),
      isSection: item.isSection,
    });
  }
  return { items };
}

export interface QuoteApiPayload {
  type: "QUOTE" | "ESTIMATE";
  title: string | null;
  clientId: string | null;
  issueDate: string;
  validUntil: string | null;
  taxMode: TaxMode;
  taxRate: number;
  discountType: DocumentDiscountType;
  discountValue: number;
  notes: string | null;
  paymentTerms: string | null;
  items: {
    name: string;
    description: string | null;
    unit: string | null;
    quantity: number;
    unitPrice: number;
    discountPercent: number;
    taxRate: number | null;
    isSection: boolean;
  }[];
}

/**
 * Builds the API payload. Returns null when the document is not saveable —
 * the same rule the server enforces: at least one non-section item with a
 * name and quantity > 0.
 */
export function buildPayload(state: EditorDocumentState): QuoteApiPayload | null {
  const hasValidItem = state.items.some(
    (item) => !item.isSection && item.name.trim() !== "" && (parseQuantity(item.quantity) ?? 0) > 0
  );
  if (!hasValidItem) return null;

  return {
    type: state.type,
    title: state.title.trim() || null,
    clientId: state.client?.id ?? null,
    issueDate: state.issueDate,
    validUntil: state.validUntil || null,
    taxMode: state.taxMode,
    taxRate: parsePercent(state.taxRate) ?? 0,
    discountType: state.discountType,
    discountValue:
      state.discountType === "PERCENT"
        ? (parsePercent(state.discountValue) ?? 0)
        : state.discountType === "FIXED"
          ? (parseDollarsToMinorUnits(state.discountValue) ?? 0)
          : 0,
    notes: state.notes.trim() || null,
    paymentTerms: state.paymentTerms.trim() || null,
    items: state.items
      .filter((item) => !(item.name.trim() === "" && parseDollarsToMinorUnits(item.unitPrice) === 0))
      .map((item) => ({
        name: item.name.trim() || "Section",
        description: null,
        unit: item.isSection ? null : item.unit.trim() || null,
        quantity: item.isSection ? 0 : (parseQuantity(item.quantity) ?? 0),
        unitPrice: item.isSection ? 0 : (parseDollarsToMinorUnits(item.unitPrice) ?? 0),
        discountPercent: item.isSection ? 0 : (parsePercent(item.discountPercent) ?? 0),
        taxRate: item.isSection ? null : parseTaxRate(item.taxRate),
        isSection: item.isSection,
      })),
  };
}

export function todayIso(): string {
  const now = new Date();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  return `${now.getUTCFullYear()}-${month}-${day}`;
}

export function addDaysIso(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * QQ-004 publish gate, pure so the rule is unit-testable: the client must
 * never share/export a stale document. The gate passes only when the state
 * is a server-confirmed save of what the user sees now.
 *
 * - "dirty"/"error"/"idle" — an unsaved, failed, or unsaved-at-all state:
 *   a save is required first.
 * - "saving" — a save is in flight that raced a further edit (revision 3.3):
 *   still not confirmed, save again.
 * - "saved" — the server confirmed THIS state: safe to publish.
 */
export function shouldSaveBeforePublish(state: "idle" | "dirty" | "saving" | "saved" | "error"): boolean {
  return state !== "saved";
}
