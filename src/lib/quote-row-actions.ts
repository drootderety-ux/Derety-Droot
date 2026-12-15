/**
 * Which row/card actions a document supports, by status. Pure so the
 * dashboard table, the mobile sheet, and the document card render the same
 * set — and so the rules are unit-tested.
 * - edit: only drafts (the server locks everything else).
 * - share: always — sharing a decided document re-opens nothing, it just
 *   (re)enables the public link.
 * - pdf: always.
 * - reopen: only decided documents (APPROVED/REJECTED).
 * - delete: always (soft delete).
 */
import type { QuoteStatus } from "@/lib/quote-filters";

export type QuoteRowActionKey = "edit" | "share" | "pdf" | "reopen" | "delete";

export function availableRowActions(status: QuoteStatus): QuoteRowActionKey[] {
  const actions: QuoteRowActionKey[] = [];
  if (status === "DRAFT") actions.push("edit");
  actions.push("share", "pdf");
  if (status === "APPROVED" || status === "REJECTED") actions.push("reopen");
  actions.push("delete");
  return actions;
}
