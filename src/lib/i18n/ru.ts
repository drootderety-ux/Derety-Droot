import type { DocumentStrings } from "./document";

/**
 * Minimal ru dictionary for the document template and the public page only
 * (Изменение ТЗ №1: документ на русском по настройке профиля). The full
 * ru UI i18n lands in Stage 7 — do not grow this into an app dictionary.
 */
export const ru: DocumentStrings = {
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
  statusApproved: "Утверждено",
  statusRejected: "Отклонено",
  decisionErrorNameRequired: "Введите имя, чтобы утвердить документ.",
  decisionErrorGeneric: "Не удалось зафиксировать решение. Попробуйте ещё раз.",
};
