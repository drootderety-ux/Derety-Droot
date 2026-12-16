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

    const status = await processRefundEvent({ providerOrderId, providerEventId: "WH-REFUND-1", now: new Date(NOW.getTime() + 1000) });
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
    const replay = await processRefundEvent({ providerOrderId, providerEventId: "WH-REFUND-1", now: new Date(NOW.getTime() + 1000) });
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
    await processRefundEvent({ providerOrderId: secondOrder, providerEventId: "WH-REFUND-2", now: new Date(NOW.getTime() + 2000) });
    const afterSecond = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(afterSecond.plan).toBe("PRO");
    expect(afterSecond.proUntil!.getTime()).toBe(first.proUntil!.getTime());

    // Refund the FIRST purchase too: no Pro remains → FREE.
    await processRefundEvent({ providerOrderId: firstOrder, providerEventId: "WH-REFUND-1", now: new Date(NOW.getTime() + 3000) });
    const afterFirst = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(afterFirst.plan).toBe("FREE");
    expect(afterFirst.proUntil).toBeNull();
  });

  it("reports PAYMENT_NOT_FOUND for an unknown order", async () => {
    const status = await processRefundEvent({ providerOrderId: "missing-order", providerEventId: "WH-X", now: NOW });
    expect(status).toBe("PAYMENT_NOT_FOUND");
  });
});
