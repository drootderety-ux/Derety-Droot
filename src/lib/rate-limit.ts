/**
 * Persistent fixed-window rate limiter backed by the database (RateLimitBucket
 * table). Replaces the in-memory login limiter: buckets survive restarts and
 * are shared by every instance behind the same DATABASE_URL.
 *
 * Atomicity: the window check and the increment are a single conditional
 * `updateMany` — `where: { key, windowStart, count: { lt: max } }`. Two
 * parallel requests can never both "pass" a full window: the increment only
 * lands while count < max, and a count of 0 means "blocked or new window".
 */

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until the current window ends (for the Retry-After header). */
  retryAfterSeconds: number;
}

interface LimitRule {
  max: number;
  /** Window length in milliseconds. */
  windowMs: number;
}

export const RATE_LIMITS = {
  // Login: 5 attempts per IP+email per minute (unchanged behavior).
  login: { max: 5, windowMs: 60_000 },
  // Registration: 5 per IP per hour.
  register: { max: 5, windowMs: 60 * 60_000 },
  // Password reset requests: 3 per IP+email per hour.
  forgotPassword: { max: 3, windowMs: 60 * 60_000 },
  // Public quote page: 30 view pings per IP+token per minute.
  publicQuotePage: { max: 30, windowMs: 60_000 },
  // Public approve/reject: 10 decisions per IP+token per minute — a separate,
  // tighter budget than the page view (each hit costs a decision write).
  publicDecision: { max: 10, windowMs: 60_000 },
  // PDF export: 10 renders per user per hour (each render costs a Chromium).
  pdfRender: { max: 10, windowMs: 60 * 60_000 },
} as const satisfies Record<string, LimitRule>;

export type RateLimitName = keyof typeof RATE_LIMITS;

const CLEANUP_INTERVAL_MS = 10 * 60_000;
let lastCleanupAt = 0;

async function lazyCleanup(now: Date): Promise<void> {
  if (now.getTime() - lastCleanupAt < CLEANUP_INTERVAL_MS) return;
  lastCleanupAt = now.getTime();
  try {
    // Lazy cleanup: rows whose window has ended can be deleted — a new window
    // recreates the row. Runs at most every 10 minutes per instance.
    const { prisma } = await import("@/lib/prisma");
    await prisma.rateLimitBucket.deleteMany({ where: { windowStart: { lt: new Date(now.getTime() - 60 * 60_000) } } });
  } catch (error) {
    // Cleanup is best-effort; the limiter itself still works.
    console.error("rate-limit cleanup failed", error);
  }
}

/**
 * Consume one attempt from the named limiter for `key`. Epoch-aligned fixed
 * windows: windowStart = floor(now / windowMs) * windowMs.
 */
export async function consumeRateLimit(name: RateLimitName, key: string, now: Date = new Date()): Promise<RateLimitResult> {
  const rule = RATE_LIMITS[name];
  const windowMs = rule.windowMs;
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const windowEndMs = windowStart.getTime() + windowMs;
  const retryAfterSeconds = Math.max(1, Math.ceil((windowEndMs - now.getTime()) / 1000));
  const bucketKey = `${name}:${key}`;

  const { prisma } = await import("@/lib/prisma");
  await lazyCleanup(now);

  // Conditional upsert: the increment only lands when the current window's
  // row exists AND is below the cap. count===0 means the window is exhausted
  // or the row needs (re)creation.
  const updated = await prisma.rateLimitBucket.updateMany({
    where: { key: bucketKey, windowStart, count: { lt: rule.max } },
    data: { count: { increment: 1 } },
  });
  if (updated.count > 0) {
    return { allowed: true, retryAfterSeconds };
  }

  const existing = await prisma.rateLimitBucket.findUnique({ where: { key: bucketKey } });
  if (existing && existing.windowStart.getTime() === windowStart.getTime()) {
    // Row is current and at/over the cap → blocked.
    return { allowed: false, retryAfterSeconds };
  }

  if (existing) {
    // Stale window: reset the row to the new window in one conditional
    // update (keyed on the stale start, so a concurrent reset is a loser).
    const reset = await prisma.rateLimitBucket.updateMany({
      where: { key: bucketKey, windowStart: existing.windowStart },
      data: { windowStart, count: 1 },
    });
    if (reset.count > 0) {
      return { allowed: true, retryAfterSeconds };
    }
    // Lost the reset race — the row now belongs to the current window.
    const retry = await prisma.rateLimitBucket.updateMany({
      where: { key: bucketKey, windowStart, count: { lt: rule.max } },
      data: { count: { increment: 1 } },
    });
    return { allowed: retry.count > 0, retryAfterSeconds };
  }

  // No row at all — create it. P2002 means another request won the create;
  // that request already consumed this window's first slot from OUR count
  // (count 1 = the winner), so the re-read below decides fairly.
  try {
    await prisma.rateLimitBucket.create({
      data: { key: bucketKey, windowStart, count: 1 },
    });
    return { allowed: true, retryAfterSeconds };
  } catch (error) {
    // P2002 unique violation: another request created this window's row
    // first. Anything else is a real error.
    if ((error as { code?: string }).code !== "P2002") {
      throw error;
    }
  }

  // Lost the create race: the row now exists for this window. Try the
  // conditional increment once more — it decides whether a slot remains.
  const retry = await prisma.rateLimitBucket.updateMany({
    where: { key: bucketKey, windowStart, count: { lt: rule.max } },
    data: { count: { increment: 1 } },
  });
  return { allowed: retry.count > 0, retryAfterSeconds };
}

/**
 * Login used the limiter's failure-only semantics (count failures, not
 * requests). Kept as a thin wrapper so auth.ts keeps its shape: the check is
 * a read-only peek, recording happens only on failure.
 */
export async function loginFailuresExceeded(key: string, now: Date = new Date()): Promise<boolean> {
  const { prisma } = await import("@/lib/prisma");
  const rule = RATE_LIMITS.login;
  const windowStart = new Date(Math.floor(now.getTime() / rule.windowMs) * rule.windowMs);
  const bucket = await prisma.rateLimitBucket.findUnique({
    where: { key: `login:${key}` },
  });
  return !!bucket && bucket.windowStart.getTime() === windowStart.getTime() && bucket.count >= rule.max;
}

export async function recordLoginFailure(key: string, now: Date = new Date()): Promise<void> {
  await consumeRateLimit("login", key, now);
}

export async function clearLoginFailures(key: string): Promise<void> {
  const { prisma } = await import("@/lib/prisma");
  await prisma.rateLimitBucket.deleteMany({ where: { key: `login:${key}` } });
}
