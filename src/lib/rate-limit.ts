/**
 * In-memory login rate limiter: max MAX_FAILURES failed attempts per
 * WINDOW_MS per IP+email. Sufficient for the single-instance SQLite dev
 * deployment; a production deployment with multiple instances must move the
 * counters to a shared store.
 */

const WINDOW_MS = 60_000;
export const MAX_LOGIN_FAILURES_PER_MINUTE = 5;

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

export function loginRateLimitKey(ip: string, email: string): string {
  return `${ip.toLowerCase()}:${email.toLowerCase()}`;
}

export function isLoginBlocked(key: string, now: number = Date.now()): boolean {
  const bucket = buckets.get(key);
  if (!bucket) return false;
  if (now >= bucket.resetAt) {
    buckets.delete(key);
    return false;
  }
  return bucket.count >= MAX_LOGIN_FAILURES_PER_MINUTE;
}

export function recordLoginFailure(key: string, now: number = Date.now()): void {
  const bucket = buckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return;
  }
  bucket.count += 1;
}

export function clearLoginFailures(key: string): void {
  buckets.delete(key);
}

export function resetLoginRateLimiterForTests(): void {
  buckets.clear();
}
