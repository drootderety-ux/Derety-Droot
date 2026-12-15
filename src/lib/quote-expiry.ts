/**
 * Expiry reminder logic (Этап 7, ТЗ §4.6): a SENT document whose validity
 * window is ending gets a visible badge — "Expires in N days" inside the
 * reminder window, "Expired" once validUntil is in the past. Pure module:
 * the dashboard passes `now` so the logic is testable without clock mocks.
 *
 * External reminders (cron/email to the client) are explicitly out of scope
 * for the MVP — the ТЗ lists them in "После MVP" and they require an external
 * scheduler; the dashboard badge is the in-app reminder.
 */

/** A document is "expiring" this many days before the deadline. */
export const EXPIRY_SOON_DAYS = 7;

export type ExpiryState =
  | { kind: "expired" }
  | { kind: "expiring"; daysLeft: number }
  | { kind: "ok" };

/** One UTC day = 24h; the app clock is UTC everywhere (usagePeriod, months). */
const DAY_MS = 24 * 60 * 60 * 1000;

export function expiryState(
  status: string,
  validUntil: Date | string | null,
  now: number
): ExpiryState {
  if (status !== "SENT" || validUntil === null) return { kind: "ok" };
  const deadline = typeof validUntil === "string" ? Date.parse(validUntil) : validUntil.getTime();
  if (Number.isNaN(deadline)) return { kind: "ok" };

  // Past deadline = expired (ТЗ: бейдж «Истёк срок», если validUntil в прошлом).
  // Checked before the day math: Math.ceil(-1/DAY_MS) is -0, which would
  // otherwise slip through as "expiring with -0 days left".
  if (deadline < now) return { kind: "expired" };

  const daysLeft = Math.ceil((deadline - now) / DAY_MS);
  if (daysLeft <= EXPIRY_SOON_DAYS) return { kind: "expiring", daysLeft };
  return { kind: "ok" };
}

/** Count of SENT documents that are expired or inside the reminder window. */
export function countExpiring(
  quotes: { status: string; validUntil: Date | string | null }[],
  now: number
): number {
  return quotes.filter((quote) => expiryState(quote.status, quote.validUntil, now).kind !== "ok").length;
}
