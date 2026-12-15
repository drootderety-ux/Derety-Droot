/**
 * Strings for the shared document template and the public page (/q/[token]).
 * The document locale is a per-profile document setting, independent of the
 * signed-in user's UI locale, so these strings are resolved from props —
 * never from a session. Full app-level i18n (ru UI) lands in Stage 7.
 */

import { en } from "./en";
import { ru } from "./ru";

export type DocumentLocale = "en" | "ru";

export interface DocumentStrings {
  // Document template
  typeQuote: string;
  typeEstimate: string;
  issueDate: string;
  validUntil: string;
  billedTo: string;
  itemName: string;
  quantity: string;
  price: string;
  amount: string;
  noItems: string;
  subtotal: string;
  discountRow: string;
  discountFixedSuffix: string;
  taxPerRate: (rate: number, taxMinor: number) => string;
  taxInclusiveSuffix: string;
  totalRow: string;
  paymentTerms: string;
  notes: string;
  watermarkLabel: string;

  // Public page
  approve: string;
  reject: string;
  decisionName: string;
  decisionNamePlaceholder: string;
  decisionComment: string;
  decisionCommentPlaceholder: string;
  approveHint: string;
  decidedTitle: string;
  decidedBy: (name: string) => string;
  decidedNoName: string;
  statusSent: string;
  statusApproved: string;
  statusRejected: string;
  decisionErrorNameRequired: string;
  decisionErrorGeneric: string;
}

export const documentEn: DocumentStrings = {
  typeQuote: en.quotes.typeQuote,
  typeEstimate: en.quotes.typeEstimate,
  issueDate: en.quotes.issueDate,
  validUntil: en.quotes.validUntil,
  billedTo: "Billed to",
  itemName: en.quotes.itemName,
  quantity: en.quotes.quantity,
  price: en.quotes.price,
  amount: en.quotes.amount,
  noItems: en.quotes.noItems,
  subtotal: en.quotes.subtotal,
  discountRow: en.quotes.discountRow,
  discountFixedSuffix: "fixed",
  taxPerRate: en.quotes.taxPerRate,
  taxInclusiveSuffix: en.quotes.taxInclusive.toLowerCase(),
  totalRow: en.quotes.totalRow,
  paymentTerms: en.quotes.paymentTerms,
  notes: en.quotes.notes,
  watermarkLabel: "QuickQuote preview",

  approve: "Approve quote",
  reject: "Reject",
  decisionName: "Your name",
  decisionNamePlaceholder: "Full name (required to approve)",
  decisionComment: "Comment",
  decisionCommentPlaceholder: "Optional comment",
  approveHint: "You can approve or reject this document once. The decision is recorded with the date and your name.",
  decidedTitle: "Decision made",
  decidedBy: (name) => `Decision by ${name}`,
  decidedNoName: "Decision made",
  statusSent: "Awaiting decision",
  statusApproved: "Approved",
  statusRejected: "Rejected",
  decisionErrorNameRequired: "Please enter your name to approve.",
  decisionErrorGeneric: "Could not record the decision. Please try again.",
};

const DOCUMENT_STRINGS: Record<DocumentLocale, DocumentStrings> = { en: documentEn, ru };

export function getDocumentStrings(locale: DocumentLocale): DocumentStrings {
  return DOCUMENT_STRINGS[locale] ?? documentEn;
}
