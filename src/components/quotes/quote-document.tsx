import type { DocumentDiscountType, QuoteTotals, TaxMode } from "@/lib/quote-calc";
import { getDocumentStrings, type DocumentLocale } from "@/lib/i18n/document";

/**
 * THE QuickQuote document component (ТЗ FR-15, этап 4): the live preview in
 * the constructor, the print view (/print/[quoteId], the PDF source) and the
 * public page (/q/[token]) all render exactly this markup. Data arrives
 * through props only — no session hooks, no fetching, no browser APIs — so
 * the component is server-renderable and safe to reuse anywhere.
 *
 * Print behavior: the items table uses a real <thead>/<tfoot>; Chromium
 * repeats both on every printed page, so long documents never "cut" the
 * table or lose the totals when exported to PDF.
 */

export interface DocumentCompanyView {
  companyName: string;
  legalName?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  logoUrl?: string | null;
  brandColor: string;
  pageSize: "LETTER" | "A4";
}

export interface DocumentClientView {
  name: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
}

export interface DocumentItemView {
  name: string;
  unit: string | null;
  quantity: number;
  unitPrice: number; // minor units
  lineTotal: number; // minor units
  isSection: boolean;
}

export interface QuoteDocumentProps {
  company: DocumentCompanyView;
  client: DocumentClientView | null;
  documentType: "QUOTE" | "ESTIMATE";
  number: string | null;
  title: string | null;
  issueDate: string; // YYYY-MM-DD
  validUntil: string | null;
  currency: string;
  taxMode: TaxMode;
  taxLabel: string;
  discountType: DocumentDiscountType;
  /** PERCENT: percent value; FIXED: dollars (major units). Display only. */
  discountValue: number;
  notes: string | null;
  paymentTerms: string | null;
  items: DocumentItemView[];
  totals: QuoteTotals;
  watermark: boolean;
  locale: DocumentLocale;
}

// CSS page widths at 96 dpi (8.5in / 8.27in).
export const PAGE_WIDTH_PX = { LETTER: 816, A4: 794 } as const;

function formatMoney(minorUnits: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(minorUnits / 100);
}

function formatDate(iso: string, locale: DocumentLocale): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString(locale === "ru" ? "ru-RU" : "en-US", {
    timeZone: "UTC",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export function QuoteDocument({
  company,
  client,
  documentType,
  number,
  title,
  issueDate,
  validUntil,
  currency,
  taxMode,
  taxLabel,
  discountType,
  discountValue,
  notes,
  paymentTerms,
  items,
  totals,
  watermark,
  locale,
}: QuoteDocumentProps) {
  const t = getDocumentStrings(locale);
  const pageWidth = PAGE_WIDTH_PX[company.pageSize] ?? PAGE_WIDTH_PX.LETTER;
  const typeLabel = documentType === "QUOTE" ? t.typeQuote : t.typeEstimate;

  return (
    <div
      className="relative flex flex-col bg-white text-slate-900 shadow-md ring-1 ring-slate-200"
      style={{ width: pageWidth, minHeight: pageWidth * 11 / 8.5, fontSize: 13 }}
      aria-label={`${typeLabel} — QuickQuote`}
    >
      {watermark ? (
        <div aria-hidden className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <span className="rotate-[-30deg] text-6xl font-bold uppercase tracking-widest text-slate-200">
            {t.watermarkLabel}
          </span>
        </div>
      ) : null}

      {/* Header */}
      <div className="flex items-start justify-between gap-6 p-10 pb-6" style={{ borderBottom: `3px solid ${company.brandColor}` }}>
        <div className="min-w-0">
          {company.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- user-provided logo; plain img keeps the component portable to the print view
            <img src={company.logoUrl} alt={company.companyName} className="mb-3 max-h-16 max-w-[200px] object-contain" />
          ) : null}
          <p className="text-lg font-semibold">{company.companyName || "Your company"}</p>
          <div className="mt-1 whitespace-pre-line text-xs text-slate-500">
            {[company.legalName, company.address].filter(Boolean).join("\n") || ""}
            {(company.phone || company.email || company.website) && (
              <p>{[company.phone, company.email, company.website].filter(Boolean).join(" · ")}</p>
            )}
          </div>
        </div>
        <div className="text-right">
          <p className="text-2xl font-bold" style={{ color: company.brandColor }}>
            {typeLabel}
          </p>
          {number ? <p className="mt-1 text-sm text-slate-500">#{number}</p> : null}
          <p className="mt-2 text-xs text-slate-500">
            {t.issueDate}: {formatDate(issueDate, locale)}
          </p>
          {validUntil ? (
            <p className="text-xs text-slate-500">
              {t.validUntil}: {formatDate(validUntil, locale)}
            </p>
          ) : null}
        </div>
      </div>

      {/* Client */}
      {client ? (
        <div className="px-10 py-6">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{t.billedTo}</p>
          <p className="mt-1 font-medium">{client.name}</p>
          <p className="text-xs text-slate-500">{[client.email, client.phone].filter(Boolean).join(" · ")}</p>
          {client.address ? <p className="text-xs text-slate-500">{client.address}</p> : null}
        </div>
      ) : null}

      {title ? <p className="px-10 pb-4 text-base font-medium">{title}</p> : null}

      {/* Items + totals. thead/tfoot repeat on every printed page. */}
      <div className="px-10">
        <table className="w-full border-collapse">
          <thead className="print:table-header-group">
            <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400">
              <th className="py-2 pr-2 font-medium">{t.itemName}</th>
              <th className="py-2 pr-2 text-right font-medium">{t.quantity}</th>
              <th className="py-2 pr-2 text-right font-medium">{t.price}</th>
              <th className="py-2 text-right font-medium">{t.amount}</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={4} className="py-6 text-center text-xs text-slate-400">
                  {t.noItems}
                </td>
              </tr>
            ) : (
              items.map((item, index) =>
                item.isSection ? (
                  <tr key={`section-${index}`}>
                    <td colSpan={4} className="pt-4 pb-1 text-sm font-semibold" style={{ color: company.brandColor }}>
                      {item.name}
                    </td>
                  </tr>
                ) : (
                  <tr key={`item-${index}`} className="border-b border-slate-100">
                    <td className="py-2 pr-2">
                      {item.name}
                      {item.unit ? <span className="text-slate-400"> · {item.unit}</span> : null}
                    </td>
                    <td className="py-2 pr-2 text-right tabular-nums">{item.quantity}</td>
                    <td className="py-2 pr-2 text-right tabular-nums">{formatMoney(item.unitPrice, currency)}</td>
                    <td className="py-2 text-right tabular-nums">{formatMoney(item.lineTotal, currency)}</td>
                  </tr>
                )
              )
            )}
          </tbody>
          <tfoot className="print:table-footer-group">
            <tr>
              <td colSpan={4} className="pt-6">
                <div className="ml-auto w-72 space-y-1 text-sm">
                  <div className="flex justify-between">
                    <span className="text-slate-500">{t.subtotal}</span>
                    <span className="tabular-nums">{formatMoney(totals.subtotal, currency)}</span>
                  </div>
                  {totals.discountTotal > 0 ? (
                    <div className="flex justify-between text-slate-500">
                      <span>
                        {t.discountRow}
                        {discountType === "PERCENT"
                          ? ` (${discountValue}%)`
                          : discountType === "FIXED"
                            ? ` (${t.discountFixedSuffix})`
                            : ""}
                      </span>
                      <span className="tabular-nums">−{formatMoney(totals.discountTotal, currency)}</span>
                    </div>
                  ) : null}
                  {totals.taxBreakdown.map((group) => (
                    <div key={group.rate} className="flex justify-between">
                      <span className="text-slate-500">{t.taxPerRate(group.rate, group.tax)}</span>
                      <span className="tabular-nums">{formatMoney(group.tax, currency)}</span>
                    </div>
                  ))}
                  <div
                    className="flex justify-between border-t-2 pt-2 text-base font-semibold"
                    style={{ borderColor: company.brandColor }}
                  >
                    <span>{t.totalRow}</span>
                    <span className="tabular-nums">{formatMoney(totals.total, currency)}</span>
                  </div>
                  {taxMode === "INCLUSIVE" ? (
                    <p className="text-right text-xs text-slate-400">
                      {taxLabel} {t.taxInclusiveSuffix}
                    </p>
                  ) : null}
                </div>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Notes / payment terms */}
      {paymentTerms || notes ? (
        <div className="space-y-3 px-10 pb-10 pt-6 text-xs text-slate-600">
          {paymentTerms ? (
            <div>
              <p className="font-semibold uppercase tracking-wide text-slate-400">{t.paymentTerms}</p>
              <p className="whitespace-pre-line">{paymentTerms}</p>
            </div>
          ) : null}
          {notes ? (
            <div>
              <p className="font-semibold uppercase tracking-wide text-slate-400">{t.notes}</p>
              <p className="whitespace-pre-line">{notes}</p>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
