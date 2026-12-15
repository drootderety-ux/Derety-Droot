/**
 * Pure quote calculation core (ТЗ §4.3). No DB, no session, no clock —
 * the same function runs in the constructor for live recalculation and on
 * the server, which always recomputes totals and never trusts client sums.
 *
 * All money is in minor units (integer cents). Rounding is half-up at every
 * step onto an integer number of cents.
 *
 * Discount semantics (single source of truth for stages 4-7, including PDF):
 *
 * - Line discount: `lineTotal = roundHalfUp(quantity * unitPrice * (1 - discountPercent / 100))`.
 *   The positional discount contribution is `lineGross - lineTotal`, where
 *   `lineGross = roundHalfUp(quantity * unitPrice)`. Positional discounts are
 *   already baked into `lineTotal` — they are NOT subtracted again later.
 * - Document discount: PERCENT → `roundHalfUp(subtotal * value / 100)`;
 *   FIXED → minor units, clamped to `subtotal`. It is distributed
 *   proportionally across lines (largest-remainder method) so that per-rate
 *   tax bases stay consistent with the document total (ТЗ §4.3.5).
 * - `discountTotal` = Σ positional discounts + document discount, therefore
 *   `subtotal + documentDiscountApplied` and `discountTotal` reconcile:
 *   grossTotal − discountTotal + exclusiveTax = total.
 * - Tax base = subtotal − document discount. Per-line tax is allocated from
 *   the per-rate group tax (proportionally, largest remainder), so
 *   Σ lineItems[].taxAmount === taxTotal and Σ taxBreakdown[].tax === taxTotal.
 */

export type TaxMode = "NONE" | "EXCLUSIVE" | "INCLUSIVE";
export type DocumentDiscountType = "NONE" | "PERCENT" | "FIXED";

export interface QuoteLineInput {
  quantity: number;
  /** Minor units (cents). */
  unitPrice: number;
  /** 0-100. */
  discountPercent: number;
  /** null → inherits the document tax rate. Ignored when taxMode is NONE. */
  taxRate: number | null;
  isSection: boolean;
}

export interface QuoteDocumentInput {
  items: QuoteLineInput[];
  discountType: DocumentDiscountType;
  /** PERCENT: percent; FIXED: minor units. */
  discountValue: number;
  taxMode: TaxMode;
  /** Document-level rate; lines with taxRate null inherit it. */
  taxRate: number;
}

export interface QuoteTotalsLine {
  /** Minor units; positional discount already applied; sections are 0. */
  lineTotal: number;
  /** Effective rate used for this line; null when no tax applies. */
  taxRate: number | null;
  taxAmount: number;
}

export interface QuoteTaxRateGroup {
  rate: number;
  base: number;
  tax: number;
}

export interface QuoteTotals {
  lineItems: QuoteTotalsLine[];
  subtotal: number;
  /** Positional discounts + document discount. */
  discountTotal: number;
  taxTotal: number;
  total: number;
  taxBreakdown: QuoteTaxRateGroup[];
}

/** Half-up rounding to an integer cent for nonnegative monetary values. */
export function roundHalfUp(value: number): number {
  return Math.floor(value + 0.5);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Splits `total` cents across weights proportionally with the
 * largest-remainder method, so the parts always sum exactly to `total`
 * and no part is ever negative.
 */
export function allocateProportionally(total: number, weights: number[]): number[] {
  const weightSum = weights.reduce((sum, w) => sum + w, 0);
  if (total <= 0 || weightSum <= 0) return weights.map(() => 0);

  const exact = weights.map((w) => (w / weightSum) * total);
  const parts = exact.map((value) => Math.floor(value));
  let remainderCents = total - parts.reduce((sum, p) => sum + p, 0);

  const byLargestFraction = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);

  for (let k = 0; remainderCents > 0 && k < byLargestFraction.length; k++, remainderCents--) {
    parts[byLargestFraction[k].index] += 1;
  }
  return parts;
}

interface TaxGroup {
  rate: number;
  base: number;
  lineIndexes: number[];
}

export function calculateQuote(input: QuoteDocumentInput): QuoteTotals {
  const docTaxRate = clamp(input.taxRate, 0, 100);

  // 1. Line amounts (sections never contribute money).
  const lineGross = input.items.map((item) =>
    item.isSection ? 0 : roundHalfUp(Math.max(0, item.quantity) * Math.max(0, item.unitPrice))
  );
  const lineTotals = input.items.map((item, index) => {
    if (item.isSection) return 0;
    const percent = clamp(item.discountPercent, 0, 100);
    const raw = Math.max(0, item.quantity) * Math.max(0, item.unitPrice) * (1 - percent / 100);
    // Never exceed the gross amount regardless of float noise.
    return Math.min(roundHalfUp(raw), lineGross[index]);
  });
  const subtotal = lineTotals.reduce((sum, value) => sum + value, 0);

  // 2. Document discount, clamped so totals never go negative.
  const rawDocDiscount =
    input.discountType === "PERCENT"
      ? roundHalfUp((subtotal * clamp(input.discountValue, 0, 100)) / 100)
      : input.discountType === "FIXED"
        ? roundHalfUp(Math.max(0, input.discountValue))
        : 0;
  const docDiscount = Math.min(rawDocDiscount, subtotal);

  // 3. Distribute the document discount across lines for per-rate tax bases.
  const docDiscountShares = allocateProportionally(docDiscount, lineTotals);

  // 4. Group lines by effective tax rate.
  const groups = new Map<string, TaxGroup>();
  input.items.forEach((item, index) => {
    if (item.isSection) return;
    const rate = input.taxMode === "NONE" ? null : (item.taxRate ?? docTaxRate);
    if (rate === null) return;
    const key = rate.toFixed(4);
    const group = groups.get(key) ?? { rate, base: 0, lineIndexes: [] };
    group.base += lineTotals[index] - docDiscountShares[index];
    group.lineIndexes.push(index);
    groups.set(key, group);
  });

  // 5. Tax per rate group, then per line (allocation keeps the sums exact).
  const lineTax = new Array<number>(input.items.length).fill(0);
  const taxBreakdown: QuoteTaxRateGroup[] = [];
  for (const group of [...groups.values()].sort((a, b) => a.rate - b.rate)) {
    const groupTax =
      input.taxMode === "INCLUSIVE"
        ? roundHalfUp((group.base * group.rate) / (100 + group.rate))
        : roundHalfUp((group.base * group.rate) / 100);
    const shares = allocateProportionally(groupTax, group.lineIndexes.map((i) => lineTotals[i] - docDiscountShares[i]));
    group.lineIndexes.forEach((lineIndex, k) => {
      lineTax[lineIndex] = shares[k];
    });
    taxBreakdown.push({ rate: group.rate, base: group.base, tax: groupTax });
  }

  const documentDiscountApplied = docDiscount;
  const positionalDiscount = lineGross.reduce((sum, gross, index) => sum + (gross - lineTotals[index]), 0);
  const discountTotal = positionalDiscount + documentDiscountApplied;
  const taxTotal = taxBreakdown.reduce((sum, group) => sum + group.tax, 0);
  const netTotal = subtotal - documentDiscountApplied;
  const total = input.taxMode === "EXCLUSIVE" ? netTotal + taxTotal : netTotal;

  return {
    lineItems: input.items.map((item, index) => ({
      lineTotal: lineTotals[index],
      taxRate: item.isSection || input.taxMode === "NONE" ? null : (item.taxRate ?? docTaxRate),
      taxAmount: lineTax[index],
    })),
    subtotal,
    discountTotal,
    taxTotal,
    total,
    taxBreakdown,
  };
}
