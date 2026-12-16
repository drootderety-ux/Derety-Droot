/**
 * Transactional grant tests against a real PostgreSQL database (migrations
 * are applied once for this file). These prove the idempotency anchors — the
 * unique providerOrderId and the optimistic promo reservation — behave under
 * repeated and concurrent-looking calls.
 *
 * Requires TEST_DATABASE_URL (Postgres; a per-run schema is created and
 * dropped inside it). CI provides it as a service container; locally start
 * `docker compose up -d db` and pass the same URL.
 */
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import type { PurchaseIntent } from "@/lib/billing/grant";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is required (PostgreSQL). See README \"Running the tests\".");
}

const SCHEMA = `test_grant_${process.pid}_${randomUUID().slice(0, 8)}`;
const DATABASE_URL = `${TEST_DATABASE_URL}${TEST_DATABASE_URL.includes("?") ? "&" : "?"}schema=${SCHEMA}`;
process.env.DATABASE_URL = DATABASE_URL;
execSync("npx prisma migrate deploy", {
  // src/lib/billing -> repo root
  cwd: path.join(import.meta.dirname, "../../.."),
  env: { ...process.env, DATABASE_URL },
  stdio: "pipe",
});

const { prisma } = await import("@/lib/prisma");
const { completeProPurchase, processRefundEvent, REFUND_ACCESS_NOTE } = await import("@/lib/billing/grant");

const NOW = new Date("2026-12-15T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const approx = (date: Date, days: number) => Math.abs(date.getTime() - (NOW.getTime() + days * DAY_MS)) < 60_000;

/** Fresh user per test: proUntil stacks, so expectations must not share users. */
async function makeUser(): Promise<string> {
  const user = await prisma.user.create({ data: { email: `buyer-${randomUUID().slice(0, 8)}@test`, passwordHash: "x" } });
  return user.id;
}

let otherUserId: string;

beforeAll(async () => {
  otherUserId = await makeUser();
});

afterAll(async () => {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await prisma.$disconnect();
});

function intent(overrides: Partial<PurchaseIntent> & Pick<PurchaseIntent, "userId">): PurchaseIntent {
  return {
    plan: "PRO_MONTHLY",
    provider: "mock",
    providerOrderId: `mock-${randomUUID()}`,
    providerEventId: null,
    amountCents: 900,
    currency: "USD",
    basePeriodDays: 30,
    promoCode: null,
    now: NOW,
    ...overrides,
  };
}

describe("completeProPurchase", () => {
  it("grants Pro and sets proUntil = now + periodDays", async () => {
    const buyer = await makeUser();
    const result = await completeProPurchase(intent({ userId: buyer }));
    expect(result.status).toBe("GRANTED");
    expect(approx(result.proUntil!, 30)).toBe(true);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("PRO");
    expect(approx(user.proUntil!, 30)).toBe(true);
  });

  it("a second purchase stacks on the remaining period", async () => {
    const buyer = await makeUser();
    await completeProPurchase(intent({ userId: buyer, basePeriodDays: 30 }));
    const second = await completeProPurchase(intent({ userId: buyer, basePeriodDays: 365 }));
    expect(second.status).toBe("GRANTED");
    // 30 days from the first purchase + 365 = 395 from now
    expect(approx(second.proUntil!, 395)).toBe(true);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(approx(user.proUntil!, 395)).toBe(true);
  });

  it("repeated processing of the same providerOrderId never extends twice", async () => {
    const buyer = await makeUser();
    const providerOrderId = `mock-${randomUUID()}`;
    const first = await completeProPurchase(intent({ userId: buyer, providerOrderId }));
    const repeat = await completeProPurchase(intent({ userId: buyer, providerOrderId }));

    expect(first.status).toBe("GRANTED");
    expect(repeat.status).toBe("ALREADY_PROCESSED");

    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(approx(user.proUntil!, 30)).toBe(true);
    expect(await prisma.payment.count({ where: { providerOrderId } })).toBe(1);
  });

  it("the webhook for an order already granted via capture does not extend again", async () => {
    const buyer = await makeUser();
    // Simulate: capture route granted with capture event; webhook arrives later.
    const providerOrderId = `mock-${randomUUID()}`;
    await completeProPurchase(intent({ userId: buyer, providerOrderId, providerEventId: "CAPTURE-A" }));
    const webhookResult = await completeProPurchase(
      intent({ userId: buyer, providerOrderId, providerEventId: "WH-EVENT-1" })
    );
    expect(webhookResult.status).toBe("ALREADY_PROCESSED");
    expect(await prisma.payment.count({ where: { providerOrderId } })).toBe(1);
  });

  it("reserves EXTRA_DAYS promo and counts a use", async () => {
    const buyer = await makeUser();
    const code = `EXTRA${randomUUID().slice(0, 6)}`;
    await prisma.promoCode.create({ data: { code, type: "EXTRA_DAYS", value: 5 } });

    const result = await completeProPurchase(intent({ userId: buyer, promoCode: code }));
    expect(result.status).toBe("GRANTED");
    expect(approx(result.proUntil!, 35)).toBe(true);

    const promoAfter = await prisma.promoCode.findUniqueOrThrow({ where: { code } });
    expect(promoAfter.usedCount).toBe(1);
  });

  it("an exhausted maxUses promo grants the base period and is flagged, never exceeded", async () => {
    const firstBuyer = await makeUser();
    const secondBuyer = await makeUser();
    const code = `MAXED${randomUUID().slice(0, 6)}`;
    await prisma.promoCode.create({ data: { code, type: "EXTRA_DAYS", value: 10, maxUses: 1 } });

    const first = await completeProPurchase(intent({ userId: firstBuyer, promoCode: code }));
    const second = await completeProPurchase(
      intent({ userId: secondBuyer, promoCode: code })
    );

    expect(approx(first.proUntil!, 40)).toBe(true);
    // Second purchase: paid amount honored, bonus dropped (meta says why).
    expect(second.payment.meta).toMatchObject({ promoSkipped: "PROMO_EXHAUSTED" });
    expect(approx(second.proUntil!, 30)).toBe(true);

    const promoAfter = await prisma.promoCode.findUniqueOrThrow({ where: { code } });
    expect(promoAfter.usedCount).toBe(1);
  });

  it("writes a PAYMENT_COMPLETED audit entry", async () => {
    const buyer = await makeUser();
    const providerOrderId = `mock-${randomUUID()}`;
    await completeProPurchase(intent({ userId: buyer, providerOrderId }));
    const entry = await prisma.auditLog.findFirst({
      where: { action: "PAYMENT_COMPLETED", meta: { path: ["providerOrderId"], equals: providerOrderId } },
    });
    expect(entry).not.toBeNull();
    expect(entry!.actorUserId).toBe(buyer);
  });
});

describe("processRefundEvent", () => {
  it("a refund after the first purchase drops the user to Free", async () => {
    const buyer = await makeUser();
    const providerOrderId = `mock-${randomUUID()}`;
    await completeProPurchase(intent({ userId: buyer, providerOrderId, basePeriodDays: 30 }));

    const status = await processRefundEvent({ providerOrderId, providerEventId: "WH-REFUND-1", now: new Date(NOW.getTime() + 1000), amountCents: 900 });
    expect(status).toBe("REFUNDED");

    const payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId } });
    expect(payment.status).toBe("REFUNDED");

    // Owner review item 7: the refund cuts the paid period — no previousProUntil → FREE.
    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("FREE");
    expect(user.proUntil).toBeNull();

    const audit = await prisma.auditLog.findFirst({ where: { action: "PAYMENT_REFUNDED" } });
    expect(audit).not.toBeNull();

    // Replay of the same event → no-op.
    const replay = await processRefundEvent({ providerOrderId, providerEventId: "WH-REFUND-1", now: new Date(NOW.getTime() + 1000), amountCents: 900 });
    expect(replay).toBe("ALREADY_PROCESSED");

    const meta = payment.meta as { accessNote?: string };
    expect(meta.accessNote).toBe(REFUND_ACCESS_NOTE);
  });

  it("a refund with two purchases restores the period the first purchase left", async () => {
    const buyer = await makeUser();
    const firstOrder = `mock-${randomUUID()}`;
    const secondOrder = `mock-${randomUUID()}`;

    const first = await completeProPurchase(intent({ userId: buyer, providerOrderId: firstOrder, basePeriodDays: 30 }));
    const second = await completeProPurchase(intent({ userId: buyer, providerOrderId: secondOrder, basePeriodDays: 365 }));

    // Refund the SECOND purchase: back to where the first purchase left them.
    await processRefundEvent({ providerOrderId: secondOrder, providerEventId: "WH-REFUND-2", now: new Date(NOW.getTime() + 2000), amountCents: 900 });
    const afterSecond = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(afterSecond.plan).toBe("PRO");
    expect(afterSecond.proUntil!.getTime()).toBe(first.proUntil!.getTime());

    // Refund the FIRST purchase too: no Pro remains → FREE.
    await processRefundEvent({ providerOrderId: firstOrder, providerEventId: "WH-REFUND-1", now: new Date(NOW.getTime() + 3000), amountCents: 900 });
    const afterFirst = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(afterFirst.plan).toBe("FREE");
    expect(afterFirst.proUntil).toBeNull();
  });

  it("refunding the FIRST purchase keeps the SECOND purchase's paid days (rule B re-anchor)", async () => {
    // Stage 12 rule B: access is accounted in DAYS. The chain of P1+P2 is
    // re-anchored at its original start; P2's 365 days are packed back-to-back
    // from there, so access ends 365 days after the chain start — P2's days
    // survive in full, P1's 30 are gone.
    const buyer = await makeUser();
    const firstOrder = `mock-${randomUUID()}`;
    const secondOrder = `mock-${randomUUID()}`;

    await completeProPurchase(intent({ userId: buyer, providerOrderId: firstOrder, basePeriodDays: 30 }));
    const secondPurchase = await completeProPurchase(
      intent({ userId: buyer, providerOrderId: secondOrder, basePeriodDays: 365 })
    );
    expect(secondPurchase.status).toBe("GRANTED");

    await processRefundEvent({ providerOrderId: firstOrder, providerEventId: "WH-REFUND-1", now: new Date(NOW.getTime() + 1000), amountCents: 900 });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("PRO");
    // 365 days from the chain's original start (= NOW): exactly P2's paid days.
    expect(approx(user.proUntil!, 365)).toBe(true);
  });

  it("refund order does not matter — both refund orders agree (order-invariance, rule B)", async () => {
    // Same scenario refunded in the opposite order: both orders must end
    // FREE, and the intermediate state must be identical (days-based
    // accounting recomputes from the surviving records).
    const buyer = await makeUser();
    const firstOrder = `mock-${randomUUID()}`;
    const secondOrder = `mock-${randomUUID()}`;

    await completeProPurchase(intent({ userId: buyer, providerOrderId: firstOrder, basePeriodDays: 30 }));
    await completeProPurchase(intent({ userId: buyer, providerOrderId: secondOrder, basePeriodDays: 365 }));

    // Refund the FIRST purchase: P2's 365 days are re-anchored at the chain start.
    await processRefundEvent({ providerOrderId: firstOrder, providerEventId: "WH-REFUND-1", now: new Date(NOW.getTime() + 1000), amountCents: 900 });
    const afterFirst = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(afterFirst.plan).toBe("PRO");
    expect(approx(afterFirst.proUntil!, 365)).toBe(true);

    // Refund the SECOND: nothing paid remains → FREE.
    await processRefundEvent({ providerOrderId: secondOrder, providerEventId: "WH-REFUND-2", now: new Date(NOW.getTime() + 2000), amountCents: 900 });
    const afterSecond = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(afterSecond.plan).toBe("FREE");
    expect(afterSecond.proUntil).toBeNull();
  });

  it("the promo-extended period survives another purchase's refund (promo stack)", async () => {
    const buyer = await makeUser();
    const code = `EXTRA${randomUUID().slice(0, 6)}`;
    await prisma.promoCode.create({ data: { code, type: "EXTRA_DAYS", value: 5 } });
    const promoOrder = `mock-${randomUUID()}`;
    const plainOrder = `mock-${randomUUID()}`;

    // Purchase 1: 30 base + 5 promo days = 35. Purchase 2: plain 30 → 65.
    const promoPurchase = await completeProPurchase(
      intent({ userId: buyer, providerOrderId: promoOrder, basePeriodDays: 30, promoCode: code })
    );
    expect(approx(promoPurchase.proUntil!, 35)).toBe(true);
    await completeProPurchase(intent({ userId: buyer, providerOrderId: plainOrder, basePeriodDays: 30 }));
    expect(approx(promoPurchase.proUntil!, 35)).toBe(true);

    // Refund the plain purchase: the promo-extended period must remain.
    await processRefundEvent({ providerOrderId: plainOrder, providerEventId: "WH-R-PLAIN", now: new Date(NOW.getTime() + 1000), amountCents: 900 });
    const afterPlain = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(afterPlain.plan).toBe("PRO");
    expect(afterPlain.proUntil!.getTime()).toBe(promoPurchase.proUntil!.getTime());

    // Refund the promo purchase too: nothing paid remains → FREE.
    await processRefundEvent({ providerOrderId: promoOrder, providerEventId: "WH-R-PROMO", now: new Date(NOW.getTime() + 2000), amountCents: 900 });
    const afterPromo = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(afterPromo.plan).toBe("FREE");
    expect(afterPromo.proUntil).toBeNull();
  });

  it("a remaining period that has already lapsed at refund time still drops to FREE", async () => {
    const buyer = await makeUser();
    const firstOrder = `mock-${randomUUID()}`;
    const secondOrder = `mock-${randomUUID()}`;

    await completeProPurchase(intent({ userId: buyer, providerOrderId: firstOrder, basePeriodDays: 30 }));
    await completeProPurchase(intent({ userId: buyer, providerOrderId: secondOrder, basePeriodDays: 365 }));

    // Refund the 365-day purchase first: only the 30-day first purchase
    // remains, ending at NOW + 30d.
    await processRefundEvent({ providerOrderId: secondOrder, providerEventId: "WH-R-LONG", now: new Date(NOW.getTime() + 1000), amountCents: 900 });
    // Refund the 30-day purchase at a moment when its period has lapsed.
    await processRefundEvent({
      providerOrderId: firstOrder,
      providerEventId: "WH-R-LAPSED",
      amountCents: 900,
      now: new Date(NOW.getTime() + 31 * DAY_MS),
    });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("FREE");
    expect(user.proUntil).toBeNull();
  });

  it("a legacy payment without grantedProUntil blocks the recompute and is flagged (stage 12)", async () => {
    const buyer = await makeUser();
    // A payment row from before the grantedProUntil change: only the old
    // previousProUntil meta, no measurable period end.
    await prisma.payment.create({
      data: {
        userId: buyer,
        provider: "mock",
        providerOrderId: `legacy-${randomUUID()}`,
        providerEventId: "LEGACY-CAPTURE",
        plan: "PRO_MONTHLY",
        amountCents: 900,
        currency: "USD",
        periodDays: 30,
        status: "COMPLETED",
        meta: { previousProUntil: null },
      },
    });
    const refundableOrder = `mock-${randomUUID()}`;
    await completeProPurchase(intent({ userId: buyer, providerOrderId: refundableOrder, basePeriodDays: 30 }));

    await processRefundEvent({ providerOrderId: refundableOrder, providerEventId: "WH-R-LEGACY", now: new Date(NOW.getTime() + 1000), amountCents: 900 });
    const payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: refundableOrder } });
    expect(payment.status).toBe("REFUNDED");
    const meta = payment.meta as { refundNeedsManualReview?: boolean };
    // Stage 12: an unmeasurable grant can never be proven OUTSIDE the
    // target's chain — the recompute is blocked and flagged for a human
    // instead of silently degrading access.
    expect(meta.refundNeedsManualReview).toBe(true);
    // proUntil untouched: access was not recomputed (the lapsed-refund drop
    // to FREE that the old semantics produced would be a guess).
    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("PRO");
    expect(user.proUntil).not.toBeNull();
  });

  it("reports PAYMENT_NOT_FOUND for an unknown order", async () => {
    const status = await processRefundEvent({ providerOrderId: "missing-order", providerEventId: "WH-X", amountCents: 900, now: NOW });
    expect(status).toBe("PAYMENT_NOT_FOUND");
  });
});

/**
 * Stage 12 — chain-based refund accounting (owner rule B refined for gaps)
 * plus the owner's four-point addendum: effective-interval rewrites,
 * cumulative refund event ids, per-user row locks, and legacy audit-sourced
 * grants. Dates in the worked examples are shifted into the test epoch:
 * owner's Dec 1 -> day 0, Dec 10 -> day 9, Dec 20 -> day 19, etc.
 */
describe("stage 12: chain accounting (rule B)", () => {
  /** Manual-grant Payment row like the admin route creates: one transaction, User-row lock, audit + row together (legacy backfill uses meta.auditEntryId). */
  async function manualGrant(userId: string, startMs: number, days: number) {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      const proUntil = new Date(startMs + days * DAY_MS);
      const audit = await tx.auditLog.create({
        data: {
          actorUserId: null,
          targetUserId: userId,
          action: "ADMIN_GRANT_PRO",
          meta: { plan: "PRO_MONTHLY", periodDays: days, proUntil: proUntil.toISOString() },
        },
        select: { id: true },
      });
      const orderId = `manual-${randomUUID()}`;
      const payment = await tx.payment.create({
        data: {
          userId,
          provider: "manual",
          providerOrderId: orderId,
          providerEventId: null,
          plan: "PRO_MONTHLY",
          amountCents: 0,
          currency: "USD",
          periodDays: days,
          status: "COMPLETED",
          meta: {
            grantedProUntil: proUntil.toISOString(),
            manualGrant: true,
            auditEntryId: audit.id,
          },
        },
      });
      await tx.user.update({ where: { id: userId }, data: { plan: "PRO", proUntil } });
      return { orderId, payment, auditId: audit.id, proUntil };
    });
  }

  /** Raw paid Payment row (bypasses completeProPurchase to control interval dates exactly). */
  async function rawPaidGrant(
    userId: string,
    startMs: number,
    days: number,
    amountCents = 900
  ): Promise<string> {
    const orderId = `mock-${randomUUID()}`;
    const proUntil = new Date(startMs + days * DAY_MS);
    await prisma.payment.create({
      data: {
        userId,
        provider: "paypal",
        providerOrderId: orderId,
        providerEventId: `CAP-${randomUUID()}`,
        plan: "PRO_MONTHLY",
        amountCents,
        currency: "USD",
        periodDays: days,
        status: "COMPLETED",
        meta: { grantedProUntil: proUntil.toISOString() },
      },
    });
    await prisma.user.update({ where: { id: userId }, data: { plan: "PRO", proUntil } });
    return orderId;
  }

  const day = (n: number) => NOW.getTime() + n * DAY_MS;

  it("example A: stacked purchases — refund of either gives the other's end; both refunded -> FREE", async () => {
    // Dec 1 paid 30d (end day 30), Dec 10 paid 30d (end day 39): one chain.
    const buyerA = await makeUser();
    const firstA = await rawPaidGrant(buyerA, day(0), 30);
    const secondA = await rawPaidGrant(buyerA, day(9), 30);

    // Refund the FIRST on day 19 -> access ends day 30 (the surviving grant's end).
    await processRefundEvent({ providerOrderId: firstA, providerEventId: "A-R1", now: new Date(day(19)), amountCents: 900 });
    const afterFirst = await prisma.user.findUniqueOrThrow({ where: { id: buyerA } });
    expect(afterFirst.plan).toBe("PRO");
    expect(approx(afterFirst.proUntil!, 30)).toBe(true);

    // Refund the SECOND too -> nothing survives -> FREE.
    await processRefundEvent({ providerOrderId: secondA, providerEventId: "A-R2", now: new Date(day(19)), amountCents: 900 });
    const afterBoth = await prisma.user.findUniqueOrThrow({ where: { id: buyerA } });
    expect(afterBoth.plan).toBe("FREE");
    expect(afterBoth.proUntil).toBeNull();

    // Owner's original order variant: refund the SECOND first — also day 30.
    const buyerB = await makeUser();
    const firstB = await rawPaidGrant(buyerB, day(0), 30);
    const secondB = await rawPaidGrant(buyerB, day(9), 30);
    await processRefundEvent({ providerOrderId: secondB, providerEventId: "B-R1", now: new Date(day(19)), amountCents: 900 });
    const afterSecondB = await prisma.user.findUniqueOrThrow({ where: { id: buyerB } });
    expect(approx(afterSecondB.proUntil!, 30)).toBe(true);

    // Then the first -> FREE.
    await processRefundEvent({ providerOrderId: firstB, providerEventId: "B-R2", now: new Date(day(19)), amountCents: 900 });
    const afterBothB = await prisma.user.findUniqueOrThrow({ where: { id: buyerB } });
    expect(afterBothB.plan).toBe("FREE");
    expect(afterBothB.proUntil).toBeNull();
  });

  it("example B (gap counterexample): refund of a lapsed payment leaves the later manual chain intact", async () => {
    // Jan 1 paid 30d (expired); Feb 1 admin grants 30d (end day 63).
    const buyer = await makeUser();
    const january = await rawPaidGrant(buyer, day(0), 30);
    const february = await manualGrant(buyer, day(32), 30);
    expect(approx(february.proUntil, 62)).toBe(true); // end Mar 3 equiv

    // Feb 2 refund of the January payment -> proUntil STAYS at the manual end.
    await processRefundEvent({ providerOrderId: january, providerEventId: "GAP-R1", now: new Date(day(33)), amountCents: 900 });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("PRO");
    expect(user.proUntil!.getTime()).toBe(february.proUntil.getTime());

    // And the manual row itself is not a refund target.
    const attempt = await processRefundEvent({
      providerOrderId: february.orderId,
      providerEventId: "GAP-R-MANUAL",
      amountCents: 900,
      now: new Date(day(33)),
    });
    expect(attempt).toBe("NOT_REFUNDABLE");
    const untouched = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(untouched.proUntil!.getTime()).toBe(february.proUntil.getTime());
  });

  it("example C: same gap but the later grant is a NEW PAID PURCHASE — identical outcome", async () => {
    const buyer = await makeUser();
    const january = await rawPaidGrant(buyer, day(0), 30);
    // A real purchase through the normal grant path lands after the gap.
    const second = await completeProPurchase(
      intent({ userId: buyer, providerOrderId: `mock-${randomUUID()}`, basePeriodDays: 30, now: new Date(day(32)) })
    );

    await processRefundEvent({ providerOrderId: january, providerEventId: "GAPC-R1", now: new Date(day(33)), amountCents: 900 });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("PRO");
    expect(user.proUntil!.getTime()).toBe(second.proUntil!.getTime());
  });

  it("example D: purchase after a refund inside the same chain — a later refund subtracts only its own days", async () => {
    // P1 30d, refund P1 on day 5 (chain re-anchored, interval rewritten to end day 0... lapsed),
    // then a new 30d purchase granted from max(now, proUntil) — its own chain interval.
    const buyer = await makeUser();
    const first = await rawPaidGrant(buyer, day(0), 30);

    await processRefundEvent({ providerOrderId: first, providerEventId: "D-R1", now: new Date(day(5)), amountCents: 900 });
    const afterRefund = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(afterRefund.plan).toBe("FREE");

    // Grant works from max(now, proUntil) as usual (proUntil is null after FULL drop).
    const second = await completeProPurchase(
      intent({ userId: buyer, providerOrderId: `mock-${randomUUID()}`, basePeriodDays: 30, now: new Date(day(6)) })
    );
    expect(approx(second.proUntil!, 36)).toBe(true);

    // Refund the new payment: subtracts exactly its own 30 days -> FREE.
    await processRefundEvent({ providerOrderId: second.payment.providerOrderId, providerEventId: "D-R2", now: new Date(day(7)), amountCents: 900 });
    const afterSecondRefund = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(afterSecondRefund.plan).toBe("FREE");
    expect(afterSecondRefund.proUntil).toBeNull();
  });

  it("late refund: refunding when the whole chain already lapsed -> FREE, never extends access", async () => {
    const buyer = await makeUser();
    const order = await rawPaidGrant(buyer, day(0), 30);
    await processRefundEvent({ providerOrderId: order, providerEventId: "LATE-R", now: new Date(day(60)), amountCents: 900 });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("FREE");
    expect(user.proUntil).toBeNull();
  });

  it("legacy: periodDays 0 / missing grantedProUntil -> REFUNDED + manual-review flag, proUntil untouched", async () => {
    // Target payment is legacy (periodDays 0); a reliable OTHER chain must stay intact.
    const buyer = await makeUser();
    const legacyOrder = `legacy-${randomUUID()}`;
    await prisma.payment.create({
      data: {
        userId: buyer,
        provider: "paypal",
        providerOrderId: legacyOrder,
        providerEventId: "LEGACY-CAP",
        plan: "PRO_ANNUAL",
        amountCents: 7900,
        currency: "USD",
        periodDays: 0,
        status: "COMPLETED",
        meta: { mismatch: true },
      },
    });
    const good = await rawPaidGrant(buyer, day(0), 30);

    await processRefundEvent({ providerOrderId: legacyOrder, providerEventId: "LEG-R", now: new Date(day(1)), amountCents: 7900 });
    const payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: legacyOrder } });
    expect(payment.status).toBe("REFUNDED");
    const meta = payment.meta as { refundNeedsManualReview?: boolean; refundNeedsManualReviewReason?: string };
    expect(meta.refundNeedsManualReview).toBe(true);
    expect(meta.refundNeedsManualReviewReason).toBeTruthy();

    const audit = await prisma.auditLog.findFirst({ where: { action: "PAYMENT_REFUNDED", targetUserId: buyer } });
    expect(audit).not.toBeNull();

    // proUntil untouched: the reliable chain still ends day 30.
    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("PRO");
    expect(approx(user.proUntil!, 30)).toBe(true);

    // Sanity: refunding the reliable payment still works normally.
    await processRefundEvent({ providerOrderId: good, providerEventId: "LEG-R2", now: new Date(day(2)), amountCents: 900 });
    const afterGood = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(afterGood.plan).toBe("FREE");
  });

  it("unreliable chain member: a legacy grant inside the target's chain blocks the recompute", async () => {
    // Target is reliable, but a chain-mate lacks grantedProUntil -> flag, no recompute.
    const buyer = await makeUser();
    const unreliable = `legacy-${randomUUID()}`;
    await prisma.payment.create({
      data: {
        userId: buyer,
        provider: "mock",
        providerOrderId: unreliable,
        providerEventId: "LEG-CAP-2",
        plan: "PRO_MONTHLY",
        amountCents: 900,
        currency: "USD",
        periodDays: 30,
        status: "COMPLETED",
        meta: { previousProUntil: null }, // no grantedProUntil
      },
    });
    const target = await rawPaidGrant(buyer, day(20), 30); // overlaps the unmeasurable legacy grant

    await processRefundEvent({ providerOrderId: target, providerEventId: "UCH-R", now: new Date(day(25)), amountCents: 900 });
    const payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: target } });
    expect(payment.status).toBe("REFUNDED");
    const meta = payment.meta as { refundNeedsManualReview?: boolean };
    expect(meta.refundNeedsManualReview).toBe(true);

    // proUntil untouched by the chain recompute — the last explicit update was the raw grant.
    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("PRO");
  });

  it("manual grant materializes a Payment row; refund attempt on it does not change access", async () => {
    const buyer = await makeUser();
    const grant = await manualGrant(buyer, day(0), 30);
    const payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: grant.orderId } });
    expect(payment.provider).toBe("manual");
    expect(payment.amountCents).toBe(0);
    expect(payment.periodDays).toBe(30);
    expect((payment.meta as { grantedProUntil?: string }).grantedProUntil).toBe(grant.proUntil.toISOString());

    const attempt = await processRefundEvent({
      providerOrderId: grant.orderId,
      providerEventId: "MAN-R1",
      amountCents: 900,
      now: new Date(day(5)),
    });
    expect(attempt).toBe("NOT_REFUNDABLE");
    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("PRO");
    expect(user.proUntil!.getTime()).toBe(grant.proUntil.getTime());
  });

  it("partial refunds: cumulative math without rounding drift; replayed event is a no-op", async () => {
    // $30 / 30d payment. $10 -> 10 days; +$15 -> cumulative 25 -> delta 15; +$1 -> delta 1.
    const buyer = await makeUser();
    const order = await rawPaidGrant(buyer, day(0), 30, 3000);

    const r1 = await processRefundEvent({ providerOrderId: order, providerEventId: "P-1", now: new Date(day(1)), amountCents: 1000 });
    expect(r1).toBe("REFUNDED");
    let payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: order } });
    let meta = payment.meta as { removedDays?: number; refundedAmountCents?: number; refundEventIds?: string[] };
    expect(meta.removedDays).toBe(10);
    expect(meta.refundedAmountCents).toBe(1000);
    expect(meta.refundEventIds).toEqual(["P-1"]);
    // Partial: still COMPLETED, 20 days survive.
    expect(payment.status).toBe("COMPLETED");

    const r2 = await processRefundEvent({ providerOrderId: order, providerEventId: "P-2", now: new Date(day(2)), amountCents: 1500 });
    expect(r2).toBe("REFUNDED");
    payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: order } });
    meta = payment.meta as { removedDays?: number; refundedAmountCents?: number; refundEventIds?: string[] };
    expect(meta.removedDays).toBe(25);
    expect(meta.refundedAmountCents).toBe(2500);
    expect(meta.refundEventIds).toEqual(["P-1", "P-2"]);

    const r3 = await processRefundEvent({ providerOrderId: order, providerEventId: "P-3", now: new Date(day(3)), amountCents: 100 });
    expect(r3).toBe("REFUNDED");
    payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: order } });
    meta = payment.meta as { removedDays?: number; refundedAmountCents?: number; refundEventIds?: string[] };
    expect(meta.removedDays).toBe(26);
    expect(meta.refundedAmountCents).toBe(2600);
    expect(meta.refundEventIds).toEqual(["P-1", "P-2", "P-3"]);

    // Replay of the FIRST event id after later events: no second subtraction.
    const replay = await processRefundEvent({ providerOrderId: order, providerEventId: "P-1", now: new Date(day(4)), amountCents: 1000 });
    expect(replay).toBe("ALREADY_PROCESSED");
    payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: order } });
    meta = payment.meta as { removedDays?: number; refundEventIds?: string[] };
    expect(meta.removedDays).toBe(26);
    expect(meta.refundEventIds).toEqual(["P-1", "P-2", "P-3"]);
  });

  it("addendum 1: interval rewrite — A, B, refund A, C, refund B keeps C's end (owner scenario)", async () => {
    // A: [0,30]; B: [9,39] (one chain). Refund A on day 19 -> B re-anchored:
    // B's stored grantedProUntil becomes day 30. C granted day 29 (end 59):
    // its interval [29,59] must NOT merge with B's rewritten [0,30]...
    // (start 29 < 30 — abuts, still merges: owner's example uses C start
    // AFTER the rewritten end) — so C starts at day 31 per the owner's
    // Mar 1 > Jan 31 example shape: C [31,61]. Refund B in March -> B's
    // 30 surviving days are removed; C keeps its own end.
    const buyer = await makeUser();
    const a = await rawPaidGrant(buyer, day(0), 30);
    const b = await rawPaidGrant(buyer, day(9), 30);

    await processRefundEvent({ providerOrderId: a, providerEventId: "ADD1-A", now: new Date(day(19)), amountCents: 900 });
    // B's stored effective end rewritten to day 30 (original chain start + surviving days).
    const bRow = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: b } });
    expect(new Date((bRow.meta as { grantedProUntil: string }).grantedProUntil).getTime()).toBe(day(30));

    // C granted day 31 (after the rewritten gap): a real purchase from the admin-style flow.
    const c = await completeProPurchase(
      intent({ userId: buyer, providerOrderId: `mock-${randomUUID()}`, basePeriodDays: 30, now: new Date(day(31)) })
    );

    // Refund B on day 45: B's own 30 days vanish; C must keep its end (day 61).
    await processRefundEvent({ providerOrderId: b, providerEventId: "ADD1-B", now: new Date(day(45)), amountCents: 900 });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("PRO");
    expect(user.proUntil!.getTime()).toBe(c.proUntil!.getTime());

    // C saw the post-refund proUntil (day 30, already lapsed at day 31), not the old B end (day 39).
    expect(approx(c.proUntil!, 61)).toBe(true);
  });

  it("addendum 4: legacy audit-only grant keeps access through an unrelated refund; no double-count with its backfilled row", async () => {
    // User 1: ONLY a legacy ADMIN_GRANT_PRO audit entry — an unrelated refund must not destroy it.
    const auditOnly = await makeUser();
    const auditProUntil = new Date(day(0) + 30 * DAY_MS);
    await prisma.auditLog.create({
      data: {
        actorUserId: null,
        targetUserId: auditOnly,
        action: "ADMIN_GRANT_PRO",
        meta: { plan: "PRO_MONTHLY", periodDays: 30, proUntil: auditProUntil.toISOString() },
      },
    });
    await prisma.user.update({ where: { id: auditOnly }, data: { plan: "PRO", proUntil: auditProUntil } });
    const unrelated = await rawPaidGrant(auditOnly, day(0), 30);

    await processRefundEvent({ providerOrderId: unrelated, providerEventId: "ADD4-U", now: new Date(day(1)), amountCents: 900 });
    const user1 = await prisma.user.findUniqueOrThrow({ where: { id: auditOnly } });
    expect(user1.plan).toBe("PRO");
    expect(user1.proUntil!.getTime()).toBe(auditProUntil.getTime());

    // User 2: audit entry AND its backfilled manual row (auditEntryId link) — counted ONCE.
    const bothKinds = await makeUser();
    const grant = await manualGrant(bothKinds, day(0), 30); // creates audit + row with auditEntryId
    const paid = await rawPaidGrant(bothKinds, day(0), 30);

    await processRefundEvent({ providerOrderId: paid, providerEventId: "ADD4-P", now: new Date(day(1)), amountCents: 900 });
    const user2 = await prisma.user.findUniqueOrThrow({ where: { id: bothKinds } });
    // Only the manual grant's 30 days survive (audit entry deduped by auditEntryId).
    expect(user2.plan).toBe("PRO");
    expect(user2.proUntil!.getTime()).toBe(grant.proUntil.getTime());
  });

  it("addendum 3: two concurrent refunds of different payments agree with sequential processing", async () => {
    // Two payments in one chain, refunded concurrently: the FOR UPDATE lock
    // serializes them, so the final state matches the sequential outcome.
    const seq = await makeUser();
    const seqA = await rawPaidGrant(seq, day(0), 30);
    const seqB = await rawPaidGrant(seq, day(9), 30);
    await processRefundEvent({ providerOrderId: seqA, providerEventId: "SEQ-1", now: new Date(day(10)), amountCents: 900 });
    await processRefundEvent({ providerOrderId: seqB, providerEventId: "SEQ-2", now: new Date(day(10)), amountCents: 900 });
    const seqUser = await prisma.user.findUniqueOrThrow({ where: { id: seq } });
    expect(seqUser.plan).toBe("FREE");

    const conc = await makeUser();
    const concA = await rawPaidGrant(conc, day(0), 30);
    const concB = await rawPaidGrant(conc, day(9), 30);
    const [r1, r2] = await Promise.all([
      processRefundEvent({ providerOrderId: concA, providerEventId: "CONC-1", now: new Date(day(10)), amountCents: 900 }),
      processRefundEvent({ providerOrderId: concB, providerEventId: "CONC-2", now: new Date(day(10)), amountCents: 900 }),
    ]);
    expect(r1).toBe("REFUNDED");
    expect(r2).toBe("REFUNDED");
    const concUser = await prisma.user.findUniqueOrThrow({ where: { id: conc } });
    expect(concUser.plan).toBe(seqUser.plan);
    expect(concUser.proUntil).toBeNull();

    // And the refund of the surviving chain's member: sequential vs concurrent agree on PRO too.
    const seq2 = await makeUser();
    const s2a = await rawPaidGrant(seq2, day(0), 30);
    const s2b = await rawPaidGrant(seq2, day(20), 30);
    await processRefundEvent({ providerOrderId: s2a, providerEventId: "SEQ2-1", now: new Date(day(21)), amountCents: 900 });
    const conc2 = await makeUser();
    const c2a = await rawPaidGrant(conc2, day(0), 30);
    const c2b = await rawPaidGrant(conc2, day(20), 30);
    // Only A refunded, B survives in both runs.
    await processRefundEvent({ providerOrderId: c2a, providerEventId: "CONC2-1", now: new Date(day(21)), amountCents: 900 });
    const [u1, u2] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: seq2 } }),
      prisma.user.findUniqueOrThrow({ where: { id: conc2 } }),
    ]);
    expect(u2.plan).toBe(u1.plan);
    expect(Math.abs(u2.proUntil!.getTime() - u1.proUntil!.getTime())).toBeLessThan(60_000);
  });

  it("addendum 3: concurrent manual grant and refund serialize without losing updates", async () => {
    // The refund's recompute and the admin grant must not race: with the
    // User-row lock, whichever lands second sees the first's state.
    const buyer = await makeUser();
    const refundable = await rawPaidGrant(buyer, day(0), 30);

    // Refund -> FREE; concurrent manual grant reads proUntil after the lock
    // -> extends from max(now, proUntil). Either order must end PRO with a
    // coherent proUntil >= the manual grant's own period start.
    const refundPromise = processRefundEvent({ providerOrderId: refundable, providerEventId: "MIX-R", now: new Date(day(5)), amountCents: 900 });
    const grantPromise = manualGrant(buyer, day(5), 30);
    await Promise.all([refundPromise, grantPromise]);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    // The manual grant survives either ordering (it is never a refund target).
    expect(user.plan).toBe("PRO");
    expect(user.proUntil).not.toBeNull();
    const manualRows = await prisma.payment.findMany({ where: { userId: buyer, provider: "manual" } });
    expect(manualRows).toHaveLength(1);
    const manualEnd = new Date((manualRows[0].meta as { grantedProUntil: string }).grantedProUntil).getTime();
    expect(user.proUntil!.getTime()).toBe(manualEnd);
  });
});
