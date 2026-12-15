const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Pro expiry after a purchase (Change #1: one-time payments, no renewal).
 * The new period starts from the current expiry while Pro is still active
 * (periods stack), or from now when it already lapsed — never from the
 * purchase date of an earlier period.
 */
export function proUntilAfter(
  currentProUntil: Date | null | undefined,
  now: Date,
  totalPeriodDays: number
): Date {
  const baseMs =
    currentProUntil && currentProUntil.getTime() > now.getTime() ? currentProUntil.getTime() : now.getTime();
  return new Date(baseMs + totalPeriodDays * DAY_MS);
}

/** Whole days remaining until `proUntil`, 0 when already lapsed. */
export function daysRemaining(proUntil: Date | null | undefined, now: Date): number {
  if (!proUntil) return 0;
  const diff = proUntil.getTime() - now.getTime();
  if (diff <= 0) return 0;
  return Math.ceil(diff / DAY_MS);
}
