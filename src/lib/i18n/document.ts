/**
 * Strings for the shared document template and the public page (/q/[token]).
 * The document locale is a per-profile document setting, independent of the
 * signed-in user's UI locale, so these strings are resolved from props —
 * never from a session.
 */

import { en } from "./en";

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
  statusReady: string;
  statusApproved: string;
  statusRejected: string;
  decisionErrorNameRequired: string;
  decisionErrorGeneric: string;
  expiredTitle: string;
  expiredHint: string;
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
  statusReady: "Ready — awaiting the owner's send",
  statusApproved: "Approved",
  statusRejected: "Rejected",
  decisionErrorNameRequired: "Please enter your name to approve.",
  decisionErrorGeneric: "Could not record the decision. Please try again.",
  expiredTitle: "Validity period has ended",
  expiredHint: "This document is past its validity date, so approving or rejecting is no longer possible. Contact the sender if you still need to respond.",
};

/** Russian strings for the document template and the public page. */
const documentRu: DocumentStrings = {
  typeQuote: "Коммерческое предложение",
  typeEstimate: "Смета",
  issueDate: "Дата составления",
  validUntil: "Действительно до",
  billedTo: "Заказчик",
  itemName: "Наименование",
  quantity: "Кол-во",
  price: "Цена",
  amount: "Сумма",
  noItems: "Позиции пока не добавлены.",
  subtotal: "Подытог",
  discountRow: "Скидка",
  discountFixedSuffix: "фикс.",
  taxPerRate: (rate, taxMinor) => `${rate}% — ${(taxMinor / 100).toFixed(2)}`,
  taxInclusiveSuffix: "включён в цены",
  totalRow: "Итого",
  paymentTerms: "Условия оплаты",
  notes: "Примечания",
  watermarkLabel: "QuickQuote preview",

  approve: "Утвердить смету",
  reject: "Отклонить",
  decisionName: "Ваше имя",
  decisionNamePlaceholder: "ФИО (обязательно для утверждения)",
  decisionComment: "Комментарий",
  decisionCommentPlaceholder: "Необязательный комментарий",
  approveHint: "Решение принимается один раз: будут зафиксированы дата и имя утверждающего.",
  decidedTitle: "Решение принято",
  decidedBy: (name) => `Решение: ${name}`,
  decidedNoName: "Решение принято",
  statusSent: "Ожидает решения",
  statusReady: "Готов — ожидает отправки владельцем",
  statusApproved: "Утверждено",
  statusRejected: "Отклонено",
  decisionErrorNameRequired: "Введите имя, чтобы утвердить документ.",
  decisionErrorGeneric: "Не удалось зафиксировать решение. Попробуйте ещё раз.",
  expiredTitle: "Срок действия истёк",
  expiredHint: "Срок действия документа истёк — утвердить или отклонить его больше нельзя. Если решение всё ещё нужно, свяжитесь с отправителем.",
};

const DOCUMENT_STRINGS: Record<DocumentLocale, DocumentStrings> = { en: documentEn, ru: documentRu };

export function getDocumentStrings(locale: DocumentLocale): DocumentStrings {
  return DOCUMENT_STRINGS[locale] ?? documentEn;
}
