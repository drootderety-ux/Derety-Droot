/**
 * Promo price-freeze tests against a real PostgreSQL database (owner review
 * round 3). The critical invariant: a payment is never left without a
 * result — a promo that expires or exhausts BETWEEN order creation and
 * capture does not change the frozen terms, and repeated captures/webhooks
 * never double-count a use.
 *
 * Requires TEST_DATABASE_URL (PostgreSQL). See grant.test.ts for the setup.
 */
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import path from "node:path";
import type { PurchaseIntent } from "@/lib/billing/grant";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is required (PostgreSQL). See README \"Running the tests\".");
}

const SCHEMA = `test_intent_${process.pid}_${randomUUID().slice(0, 8)}`;
const DATABASE_URL = `${TEST_DATABASE_URL}${TEST_DATABASE_URL.includes("?") ? "&" : "?"}schema=${SCHEMA}`;
process.env.DATABASE_URL = DATABASE_URL;
execSync("npx prisma migrate deploy", {
  cwd: path.join(import.meta.dirname, "../../.."),
  env: { ...process.env, DATABASE_URL },
  stdio: "pipe",
});

const { prisma } = await import("@/lib/prisma");
const { saveOrderIntent, getOrderIntent, matchFrozenAmount } = await import("@/lib/billing/intent");
const { completeProPurchase } = await import("@/lib/billing/grant");

const NOW = new Date("2026-12-15T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const approx = (date: Date, days: number) => Math.abs(date.getTime() - (NOW.getTime() + days * DAY_MS)) < 60_000;

let counter = 0;

async function makeUser(): Promise<string> {
  counter += 1;
  const user = await prisma.user.create({
    data: { email: `intent-${counter}-${randomUUID().slice(0, 8)}@test`, passwordHash: "x" },
  });
  return user.id;
}

async function makePromo(options: Partial<{ type: string; value: number; maxUses: number | null; expiresAt: Date | null; usedCount: number }> = {}) {
  const code = `FRZ${randomUUID().slice(0, 6).toUpperCase()}`;
  const promo = await prisma.promoCode.create({
    data: {
      code,
      type: options.type ?? "EXTRA_DAYS",
      value: options.value ?? 5,
      maxUses: options.maxUses ?? null,
      expiresAt: options.expiresAt ?? null,
      usedCount: options.usedCount ?? 0,
    },
  });
  return promo;
}

afterAll(async () => {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await prisma.$disconnect();
});

function frozenIntent(
  overrides: Partial<PurchaseIntent> & Pick<PurchaseIntent, "userId">
): PurchaseIntent {
  return {
    plan: "PRO_MONTHLY",
    provider: "paypal",
    providerOrderId: `pp-${randomUUID()}`,
    providerEventId: null,
    amountCents: 900,
    currency: "USD",
    basePeriodDays: 30,
    promoCode: null,
    now: NOW,
    ...overrides,
  };
}

describe("saveOrderIntent / getOrderIntent", () => {
  it("round-trips the frozen terms; re-saving the same order is idempotent", async () => {
    const userId = await makeUser();
    const providerOrderId = `pp-${randomUUID()}`;
    const input = {
      provider: "paypal",
      providerOrderId,
      userId,
      plan: "PRO_MONTHLY",
      promoCode: null,
      expectedAmountCents: 900,
      expectedCurrency: "USD",
      basePeriodDays: 30,
      promoExtraDays: 0,
    };
    await saveOrderIntent(input);
    await saveOrderIntent(input); // retry-safe upsert

    const intent = await getOrderIntent(providerOrderId);
    expect(intent).toMatchObject({
      userId,
      plan: "PRO_MONTHLY",
      expectedAmountCents: 900,
      expectedCurrency: "USD",
      basePeriodDays: 30,
      promoExtraDays: 0,
    });
  });
});

describe("matchFrozenAmount", () => {
  it("accepts the captured amount matching the frozen expectation", () => {
    expect(
      matchFrozenAmount({ expectedAmountCents: 720, expectedCurrency: "USD" }, { amountCents: 720, currency: "usd" })
    ).toEqual({ ok: true });
  });

  it("mismatches a different amount or currency", () => {
    const intent = { expectedAmountCents: 720, expectedCurrency: "USD" };
    expect(matchFrozenAmount(intent, { amountCents: 900, currency: "USD" }).ok).toBe(false);
    expect(matchFrozenAmount(intent, { amountCents: 720, currency: "EUR" }).ok).toBe(false);
  });

  it("mismatches explicitly when the event carries no currency (owner review round 4)", () => {
    // The webhook used to feed the expected currency into this check —
    // comparing the value with itself. A missing actual currency must be
    // an explicit mismatch, never silently replaced by the expectation.
    const intent = { expectedAmountCents: 720, expectedCurrency: "USD" };
    const match = matchFrozenAmount(intent, { amountCents: 720, currency: null });
    expect(match.ok).toBe(false);
    if (!match.ok) {
      expect(match.expectedCurrency).toBe("USD");
      expect(match.actualCurrency).toBe("UNKNOWN");
    }
  });
});

describe("frozen promo grant", () => {
  it("a promo that EXPIRES after order creation keeps the frozen terms — payment never left without a result", async () => {
    const buyer = await makeUser();
    const promo = await makePromo({ type: "EXTRA_DAYS", value: 5 });
    const providerOrderId = `pp-${randomUUID()}`;

    // Order created while the promo was valid: terms frozen with +5 days.
    await saveOrderIntent({
      provider: "paypal",
      providerOrderId,
      userId: buyer,
      plan: "PRO_MONTHLY",
      promoCode: promo.code,
      expectedAmountCents: 900,
      expectedCurrency: "USD",
      basePeriodDays: 30,
      promoExtraDays: 5,
    });

    // The code expires while the buyer is on PayPal's approval screen.
    await prisma.promoCode.update({ where: { code: promo.code }, data: { expiresAt: new Date(NOW.getTime() - DAY_MS) } });

    // Capture arrives for the frozen amount — the FROZEN amount check passes
    // (recomputing the price for the lapsed code would expect the full 900
    // and MISmatch); the grant honors the frozen +5 days.
    const match = await getOrderIntent(providerOrderId);
    expect(match).not.toBeNull();
    expect(matchFrozenAmount(match!, { amountCents: 900, currency: "USD" }).ok).toBe(true);

    const result = await completeProPurchase(
      frozenIntent({
        userId: buyer,
        providerOrderId,
        amountCents: 900,
        promoCode: promo.code,
        frozenPromo: { code: promo.code, extraDays: 5 },
      })
    );
    expect(result.status).toBe("GRANTED");
    expect(approx(result.proUntil!, 35)).toBe(true);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("PRO");
    expect(approx(user.proUntil!, 35)).toBe(true);

    // Promo usage reserved exactly once for the successful capture.
    const promoAfter = await prisma.promoCode.findUniqueOrThrow({ where: { code: promo.code } });
    expect(promoAfter.usedCount).toBe(1);
  });

  it("a repeated capture/webhook for the same order never increments usedCount twice", async () => {
    const buyer = await makeUser();
    const promo = await makePromo({ type: "PERCENT_OFF", value: 25, maxUses: 2 });
    const providerOrderId = `pp-${randomUUID()}`;

    await saveOrderIntent({
      provider: "paypal",
      providerOrderId,
      userId: buyer,
      plan: "PRO_MONTHLY",
      promoCode: promo.code,
      expectedAmountCents: 675, // 900 - 25%
      expectedCurrency: "USD",
      basePeriodDays: 30,
      promoExtraDays: 0,
    });

    // Capture grants; the webhook replays the same order later.
    const intent = frozenIntent({
      userId: buyer,
      providerOrderId,
      amountCents: 675,
      promoCode: promo.code,
      frozenPromo: { code: promo.code, extraDays: 0 },
    });
    const first = await completeProPurchase({ ...intent, providerEventId: "CAPTURE-1" });
    const replay = await completeProPurchase({ ...intent, providerEventId: "WEBHOOK-1" });

    expect(first.status).toBe("GRANTED");
    expect(replay.status).toBe("ALREADY_PROCESSED");

    const promoAfter = await prisma.promoCode.findUniqueOrThrow({ where: { code: promo.code } });
    expect(promoAfter.usedCount).toBe(1);
    expect(await prisma.payment.count({ where: { providerOrderId } })).toBe(1);
  });

  it("a promo exhausted by a PARALLEL capture never exceeds maxUses — but the frozen period is still granted", async () => {
    const buyerA = await makeUser();
    const buyerB = await makeUser();
    const promo = await makePromo({ type: "EXTRA_DAYS", value: 10, maxUses: 1 });
    const providerOrderId = `pp-${randomUUID()}`;

    // Order A created while the code had one use left.
    await saveOrderIntent({
      provider: "paypal",
      providerOrderId,
      userId: buyerA,
      plan: "PRO_MONTHLY",
      promoCode: promo.code,
      expectedAmountCents: 900,
      expectedCurrency: "USD",
      basePeriodDays: 30,
      promoExtraDays: 10,
    });

    // Order B (no freeze — legacy path) consumes the last use first.
    const legacy = await completeProPurchase(
      frozenIntent({ userId: buyerB, amountCents: 900, promoCode: promo.code })
    );
    expect(legacy.status).toBe("GRANTED");

    // Buyer A's capture arrives: the client paid the frozen amount, so the
    // frozen period is granted; maxUses is never exceeded (no increment) and
    // the overdraw is recorded in payment.meta.
    const result = await completeProPurchase(
      frozenIntent({
        userId: buyerA,
        providerOrderId,
        amountCents: 900,
        promoCode: promo.code,
        frozenPromo: { code: promo.code, extraDays: 10 },
      })
    );
    expect(result.status).toBe("GRANTED");
    expect(approx(result.proUntil!, 40)).toBe(true);

    const promoAfter = await prisma.promoCode.findUniqueOrThrow({ where: { code: promo.code } });
    expect(promoAfter.usedCount).toBe(1);
    expect(result.payment.meta).toMatchObject({ promoOverdrawn: true });
  });

  it("a real amount tamper still mismatches against the frozen expectation", async () => {
    const buyer = await makeUser();
    const providerOrderId = `pp-${randomUUID()}`;
    await saveOrderIntent({
      provider: "paypal",
      providerOrderId,
      userId: buyer,
      plan: "PRO_MONTHLY",
      promoCode: null,
      expectedAmountCents: 900,
      expectedCurrency: "USD",
      basePeriodDays: 30,
      promoExtraDays: 0,
    });
    const match = await getOrderIntent(providerOrderId);
    expect(matchFrozenAmount(match!, { amountCents: 1, currency: "USD" }).ok).toBe(false);
  });
});
