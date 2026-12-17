/**
 * Concurrency tests against a real PostgreSQL database (owner review items
 * 3, 4, 8): the atomic decision, the persistent rate limiter, and the
 * Free-plan quota gate must hold under parallel callers.
 *
 * Requires TEST_DATABASE_URL (Postgres; a per-run schema is created and
 * dropped inside it). CI provides it as a service container; locally start
 * `docker compose up -d db` and pass the same URL.
 */
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import path from "node:path";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is required (PostgreSQL). See README \"Running the tests\".");
}

const SCHEMA = `test_hardening_${process.pid}_${randomUUID().slice(0, 8)}`;
const DATABASE_URL = `${TEST_DATABASE_URL}${TEST_DATABASE_URL.includes("?") ? "&" : "?"}schema=${SCHEMA}`;
process.env.DATABASE_URL = DATABASE_URL;
execSync("npx prisma migrate deploy", {
  cwd: path.join(import.meta.dirname, "../.."),
  env: { ...process.env, DATABASE_URL },
  stdio: "pipe",
});

const { prisma } = await import("@/lib/prisma");
const { applyDecisionAtomic } = await import("@/lib/quote-decision-server");
const { consumeQuoteQuota } = await import("@/lib/plan-limits");
const { consumeRateLimit } = await import("@/lib/rate-limit");

const NOW = new Date("2026-12-15T12:00:00Z");

async function makeUser(): Promise<string> {
  const user = await prisma.user.create({ data: { email: `hardening-${randomUUID().slice(0, 8)}@test`, passwordHash: "x" } });
  return user.id;
}

/** A SENT quote with a public token, owned by userId. */
async function makeSentQuote(userId: string, opts: { validUntil?: Date | null } = {}): Promise<{ id: string; token: string }> {
  const token = `tok-${randomUUID()}`;
  const quote = await prisma.quote.create({
    data: {
      userId,
      type: "QUOTE",
      number: "T-001",
      status: "SENT",
      clientSnapshot: { name: "Test Client" },
      companySnapshot: { companyName: "Test Co" },
      issueDate: NOW,
      validUntil: opts.validUntil === undefined ? new Date(NOW.getTime() + 7 * 24 * 60 * 60 * 1000) : opts.validUntil,
      currency: "USD",
      taxMode: "NONE",
      taxRate: 0,
      subtotal: 0,
      discountTotal: 0,
      taxTotal: 0,
      total: 0,
      publicToken: token,
      publicEnabled: true,
      sentAt: NOW,
    },
  });
  return { id: quote.id, token };
}

afterAll(async () => {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await prisma.$disconnect();
});

describe("applyDecisionAtomic (owner review item 3)", () => {
  it("two parallel decisions on the same document produce exactly one event", async () => {
    const userId = await makeUser();
    const { id, token } = await makeSentQuote(userId);

    const input = {
      decision: "APPROVED" as const,
      decisionByName: "Client",
      decisionComment: null,
      decisionIp: null,
      decisionUserAgent: null,
    };
    const [a, b] = await Promise.all([
      applyDecisionAtomic(id, token, input, NOW),
      applyDecisionAtomic(id, token, input, NOW),
    ]);

    // Exactly one request performed the write.
    const winners = [a, b].filter((r) => r.appliedByThisRequest);
    expect(winners).toHaveLength(1);

    // Both get an outcome describing the same final state (winner applied,
    // loser idempotent/unchanged) — the loser never reports an error.
    for (const result of [a, b]) {
      expect(result.outcome.kind).not.toBe("error");
    }

    // Exactly one decision event was written.
    const events = await prisma.quoteEvent.findMany({ where: { quoteId: id, type: "APPROVED" } });
    expect(events).toHaveLength(1);

    const quote = await prisma.quote.findUniqueOrThrow({ where: { id } });
    expect(quote.status).toBe("APPROVED");
    expect(quote.decidedAt).not.toBeNull();
  });

  it("an expired document cannot be decided — DOCUMENT_EXPIRED (410)", async () => {
    const userId = await makeUser();
    const { id, token } = await makeSentQuote(userId, { validUntil: new Date(NOW.getTime() - 1000) });

    const result = await applyDecisionAtomic(id, token, {
      decision: "APPROVED",
      decisionByName: "Client",
      decisionComment: null,
      decisionIp: null,
      decisionUserAgent: null,
    }, NOW);

    expect(result.outcome).toMatchObject({ kind: "error", code: "DOCUMENT_EXPIRED" });
    expect(result.appliedByThisRequest).toBe(false);

    const quote = await prisma.quote.findUniqueOrThrow({ where: { id } });
    expect(quote.status).toBe("SENT");
    expect(quote.decidedAt).toBeNull();
  });

  it("a document without validUntil can always be decided", async () => {
    const userId = await makeUser();
    const { id, token } = await makeSentQuote(userId, { validUntil: null });

    const result = await applyDecisionAtomic(id, token, {
      decision: "REJECTED",
      decisionByName: null,
      decisionComment: null,
      decisionIp: null,
      decisionUserAgent: null,
    }, NOW);

    expect(result.outcome.kind).toBe("applied");
    expect(result.appliedByThisRequest).toBe(true);
  });
});

describe("consumeQuoteQuota (owner review item 8)", () => {
  it("N parallel creations at a limit of 3 succeed exactly 3 times", async () => {
    const userId = await makeUser();

    // The Free limit comes from PRICING (3/month). Temporarily grant the user
    // no plan change; instead simulate the boundary by consuming to the edge.
    // Free maxQuotesPerMonth = 3.
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => consumeQuoteQuota(userId, NOW))
    );
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(3);
    expect(rejected).toHaveLength(5);
    for (const r of rejected as PromiseRejectedResult[]) {
      expect((r.reason as { code?: string }).code).toBe("PLAN_LIMIT_REACHED");
    }

    const counter = await prisma.usageCounter.findUniqueOrThrow({
      where: { userId_period: { userId, period: "2026-12" } },
    });
    expect(counter.quotesCreated).toBe(3);
  });

  it("a Pro user (limit null) is unlimited and no counter row is spent", async () => {
    const userId = await makeUser();
    await prisma.user.update({ where: { id: userId }, data: { plan: "PRO", proUntil: new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000) } });
    await Promise.all(Array.from({ length: 5 }, () => consumeQuoteQuota(userId, NOW)));
    // Pro returns before the quota math — no UsageCounter row is created.
    const counter = await prisma.usageCounter.findUnique({
      where: { userId_period: { userId, period: "2026-12" } },
    });
    expect(counter).toBeNull();
  });
});

describe("consumeRateLimit (owner review item 4)", () => {
  // The limiter derives its epoch-aligned fixed windows from the `now`
  // parameter (default: the real clock). These tests used to call it without
  // `now`, so a slow DB round-trip under full parallel suite load could push
  // a call sequence across a minute/hour boundary mid-test — the window then
  // resets (correct limiter behavior, by design) and the drained-count
  // assertions break. That was the hardening-concurrency flake. Pinning
  // `now` lands every sequence in one deterministic window and isolates each
  // test's bucket keys, without touching what is asserted.
  const RATE_NOW = NOW;
  /** Per-test unique key: limiter state never leaks between tests. */
  const uniqueKey = (label: string) => `${label}-${randomUUID()}`;

  it("allows up to max per window then blocks, with Retry-After", async () => {
    // login: 5 per minute.
    const key = uniqueKey("ip");
    const results = [];
    for (let i = 0; i < 7; i++) {
      results.push(await consumeRateLimit("login", key, RATE_NOW));
    }
    expect(results.slice(0, 5).every((r) => r.allowed)).toBe(true);
    expect(results.slice(5).every((r) => !r.allowed)).toBe(true);
    for (const r of results.slice(5)) {
      expect(r.retryAfterSeconds).toBeGreaterThan(0);
      expect(r.retryAfterSeconds).toBeLessThanOrEqual(60);
    }
  });

  it("keys are independent", async () => {
    const a = await consumeRateLimit("register", uniqueKey("ip-a"), RATE_NOW);
    const b = await consumeRateLimit("register", uniqueKey("ip-b"), RATE_NOW);
    expect(a.allowed && b.allowed).toBe(true);
  });

  it("parallel callers cannot exceed the cap", async () => {
    const key = uniqueKey("flood-key");
    const results = await Promise.all(
      Array.from({ length: 10 }, () => consumeRateLimit("forgotPassword", key, RATE_NOW))
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(3); // forgotPassword max = 3
    expect(results.filter((r) => !r.allowed)).toHaveLength(7);
  });

  it("a stale window resets the bucket", async () => {
    const key = uniqueKey("stale");
    for (let i = 0; i < 5; i++) await consumeRateLimit("login", key, RATE_NOW);
    expect((await consumeRateLimit("login", key, RATE_NOW)).allowed).toBe(false);

    // Simulate window rollover deterministically: drag the row's windowStart
    // two windows into the past, then consume at the pinned RATE_NOW — the
    // limiter must treat the row as stale and reset it.
    const { RateLimitWindowShift } = await shiftWindow(key);
    expect(RateLimitWindowShift).toBe(true);
    expect((await consumeRateLimit("login", key, RATE_NOW)).allowed).toBe(true);
  });

  /** Move the bucket's windowStart one window into the past. */
  async function shiftWindow(key: string): Promise<{ RateLimitWindowShift: boolean }> {
    const bucket = await prisma.rateLimitBucket.findUnique({ where: { key: `login:${key}` } });
    if (!bucket) throw new Error("bucket missing");
    await prisma.rateLimitBucket.update({
      where: { key: `login:${key}` },
      data: { windowStart: new Date(RATE_NOW.getTime() - 2 * 60_000) },
    });
    return { RateLimitWindowShift: true };
  }
});

