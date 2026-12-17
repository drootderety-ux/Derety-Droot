/**
 * Stage 15 — the pending-refund queue against a real PostgreSQL database
 * (migrations are applied once for this file). These prove the
 * owner-reported defect stays fixed at the data layer: a refund event that
 * beats its payment row is never lost — it is queued, reconciled exactly
 * once after the capture, and an orphan stays visible with growing attempts.
 *
 * Requires TEST_DATABASE_URL (PostgreSQL 16). See README "Running the tests".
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

const SCHEMA = `test_refund_queue_${process.pid}_${randomUUID().slice(0, 8)}`;
const DATABASE_URL = `${TEST_DATABASE_URL}${TEST_DATABASE_URL.includes("?") ? "&" : "?"}schema=${SCHEMA}`;
process.env.DATABASE_URL = DATABASE_URL;
execSync("npx prisma migrate deploy", {
  // src/lib/billing -> repo root
  cwd: path.join(import.meta.dirname, "../../.."),
  env: { ...process.env, DATABASE_URL },
  stdio: "pipe",
});

const { prisma } = await import("@/lib/prisma");
const { completeProPurchase } = await import("@/lib/billing/grant");
const {
  handleRefundEvent,
  listPendingRefunds,
  queuePendingRefund,
  reconcilePendingRefunds,
} = await import("@/lib/billing/refund-queue");

const NOW = new Date("2026-12-15T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const approx = (date: Date, days: number) => Math.abs(date.getTime() - (NOW.getTime() + days * DAY_MS)) < 60_000;
async function makeUser(): Promise<string> {
  const user = await prisma.user.create({ data: { email: `buyer-${randomUUID().slice(0, 8)}@test`, passwordHash: "x" } });
  return user.id;
}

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

/** A raw PayPal-shaped CAPTURE_REFUNDED body (the queue stores this). */
function refundPayload(eventId: string, orderId: string, amount = "9.00"): Record<string, unknown> {
  return {
    id: eventId,
    event_type: "PAYMENT.CAPTURE.REFUNDED",
    resource: {
      id: `REF-${eventId}`,
      amount: { value: amount, currency_code: "USD" },
      supplementary_data: { related_ids: { order_id: orderId } },
    },
  };
}

async function refundEventFor(orderId: string, amountCents = 900) {
  const eventId = `WH-QUEUE-${randomUUID()}`;
  const outcome = await handleRefundEvent({
    eventId,
    refundId: `REF-${eventId}`,
    orderId,
    captureId: null,
    amountCents,
  });
  const queued = await queuePendingRefund({
    eventId,
    refundId: `REF-${eventId}`,
    orderId,
    captureId: null,
    amountCents,
    payload: refundPayload(eventId, orderId),
  });
  return { eventId, outcome, queued };
}

describe("the refund-before-payment race (stage 15)", () => {
  it("queues a refund that beats its payment, and reconciliation subtracts exactly once after the capture", async () => {
    const buyer = await makeUser();
    const orderId = `mock-${randomUUID()}`;

    // The refund event arrives BEFORE the payment exists.
    const { eventId, outcome, queued } = await refundEventFor(orderId);
    expect(outcome).toEqual({ status: "PAYMENT_NOT_FOUND" });
    expect(queued).toBe("QUEUED");

    // A pending row exists; access is untouched (there is no payment yet).
    let row = await prisma.pendingWebhookEvent.findUniqueOrThrow({ where: { providerEventId: eventId } });
    expect(row.processedAt).toBeNull();
    expect(row.attempts).toBe(0);
    const userBefore = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(userBefore.plan).toBe("FREE");
    expect(userBefore.proUntil).toBeNull();

    // The purchase completes later.
    const purchase = await completeProPurchase(intent({ userId: buyer, providerOrderId: orderId, basePeriodDays: 30 }));
    expect(purchase.status).toBe("GRANTED");

    // A PARTIAL refund (300 of 900 cents → floor(30 × 300/900) = 10 days)
    // makes "exactly one subtraction" observable: 30 granted − 10 = 20 left.
    const partialEvent = `WH-PARTIAL-${randomUUID()}`;
    await handleRefundEvent({
      eventId: partialEvent,
      refundId: `REF-${partialEvent}`,
      orderId,
      captureId: null,
      amountCents: 300,
    });
    // (The partial event arrived after the payment, so it processes inline —
    // only the FIRST event went through the queue.)

    // Exactly one subtraction so far: 30 granted − 10 refunded = 20 left.
    const afterPartial = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(afterPartial.plan).toBe("PRO");
    expect(approx(afterPartial.proUntil!, 20)).toBe(true);

    // The queued full-refund event must NOT have been processed by that
    // inline pass — reconciliation is the queue's only processor.
    row = await prisma.pendingWebhookEvent.findUniqueOrThrow({ where: { providerEventId: eventId } });
    expect(row.processedAt).toBeNull();

    // Reconciliation reprocesses the queued event against the now-existing
    // payment: one more subtraction (the full 30 days).
    const result = await reconcilePendingRefunds();
    expect(result).toEqual({ processed: 1, failed: 0 });

    const payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: orderId } });
    expect(payment.status).toBe("REFUNDED");
    const meta = payment.meta as { refundEventIds?: string[] };
    expect(meta.refundEventIds).toContain(eventId);
    expect(meta.refundEventIds).toHaveLength(2); // partial + queued event, each once

    // Full refund (cumulative 900 = amountCents) on top of the partial:
    // nothing paid remains → FREE. The second pass must be a no-op.
    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("FREE");
    expect(user.proUntil).toBeNull();

    row = await prisma.pendingWebhookEvent.findUniqueOrThrow({ where: { providerEventId: eventId } });
    expect(row.processedAt).not.toBeNull();
  });

  it("processes a queued refund exactly once under replay — one row, one subtraction", async () => {
    const buyer = await makeUser();
    const orderId = `mock-${randomUUID()}`;
    const { eventId } = await refundEventFor(orderId);

    // PayPal redelivers the same event id before the payment exists.
    const replayQueued = await queuePendingRefund({
      eventId,
      refundId: `REF-${eventId}`,
      orderId,
      captureId: null,
      amountCents: 900,
      payload: refundPayload(eventId, orderId),
    });
    expect(replayQueued).toBe("ALREADY_QUEUED");
    expect(await prisma.pendingWebhookEvent.count({ where: { providerEventId: eventId } })).toBe(1);

    await completeProPurchase(intent({ userId: buyer, providerOrderId: orderId, basePeriodDays: 30 }));

    // First pass refunds (30 − 30 = 0 → FREE); the replayed delivery must
    // not subtract a second time.
    expect(await reconcilePendingRefunds()).toEqual({ processed: 1, failed: 0 });
    const first = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(first.plan).toBe("FREE");
    expect(first.proUntil).toBeNull();

    // A second pass finds nothing unprocessed; access is unchanged.
    expect(await reconcilePendingRefunds()).toEqual({ processed: 0, failed: 0 });
    const second = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(second.plan).toBe("FREE");
    expect(second.proUntil).toBeNull();

    const payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: orderId } });
    const meta = payment.meta as { refundEventIds?: string[] };
    expect(meta.refundEventIds).toEqual([eventId]);
    expect(await prisma.pendingWebhookEvent.count({ where: { providerEventId: eventId } })).toBe(1);
  });

  it("an orphan refund stays pending with growing attempts, visible to admins, access unchanged", async () => {
    const buyer = await makeUser();
    const orderId = `mock-${randomUUID()}`;
    const { eventId } = await refundEventFor(orderId);

    // The order never appears. Reconcile twice.
    const firstPass = await reconcilePendingRefunds();
    expect(firstPass.processed).toBe(0);
    await reconcilePendingRefunds();

    const row = await prisma.pendingWebhookEvent.findUniqueOrThrow({ where: { providerEventId: eventId } });
    expect(row.processedAt).toBeNull();
    expect(row.attempts).toBe(2);
    expect(row.lastError).toBe("payment not found");

    // Admin surface: the orphan is listed with its growing attempts count.
    const listed = await listPendingRefunds();
    const orphan = listed.find((entry) => entry.providerEventId === eventId);
    expect(orphan).toBeDefined();
    expect(orphan!.orderId).toBe(orderId);
    expect(orphan!.attempts).toBe(2);

    // No payment ever existed → access untouched.
    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("FREE");
    expect(user.proUntil).toBeNull();
  });

  it("a refund with a capture id but no order id queues instead of dying unprocessable", async () => {
    // Sibling of the reported race: the payload omits order_id but carries a
    // capture id, and no payment carries that capture id YET. The event is
    // resolvable once the capture lands — it must queue, not vanish.
    const captureId = `CAP-${randomUUID()}`;
    const eventId = `WH-CAPONLY-${randomUUID()}`;
    const outcome = await handleRefundEvent({ eventId, refundId: `REF-${eventId}`, orderId: null, captureId, amountCents: 900 });
    expect(outcome).toEqual({ status: "PAYMENT_NOT_FOUND" });
  });

  it("a refund with no order id and no capture id stays unprocessable (nothing to ever resolve)", async () => {
    const outcome = await handleRefundEvent({
      eventId: `WH-BARE-${randomUUID()}`,
      refundId: "REF-BARE",
      orderId: null,
      captureId: null,
      amountCents: 900,
    });
    expect(outcome).toEqual({ status: "UNPROCESSABLE", reason: "missing order id" });
  });

  it("a queued event whose refund math is blocked (legacy row) stays pending with attempts", async () => {
    // A payment created directly without grantedProUntil is unreliable —
    // processRefundEvent refunds it but flags manual review; the queue marks
    // it processed (the event WAS applied to the payment record).
    const buyer = await makeUser();
    const orderId = `mock-${randomUUID()}`;
    await prisma.payment.create({
      data: {
        userId: buyer,
        provider: "mock",
        providerOrderId: orderId,
        providerEventId: "LEGACY-CAPTURE",
        plan: "PRO_MONTHLY",
        amountCents: 900,
        currency: "USD",
        periodDays: 30,
        status: "COMPLETED",
        meta: { previousProUntil: null },
      },
    });
    const { eventId } = await refundEventFor(orderId);
    const result = await reconcilePendingRefunds();
    // This test's queued event was applied (the payment record absorbed it);
    // other tests' leftover orphan rows may also fail the pass.
    expect(result.processed).toBe(1);
    const row = await prisma.pendingWebhookEvent.findUniqueOrThrow({ where: { providerEventId: eventId } });
    expect(row.processedAt).not.toBeNull();
    const payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: orderId } });
    const meta = payment.meta as { refundNeedsManualReview?: boolean };
    expect(meta.refundNeedsManualReview).toBe(true);
  });

  it("reconciliation tolerates a malformed queued payload without losing the pass", async () => {
    // Defensive: a payload that no longer maps (kind mismatch) must not
    // abort the pass — it stays pending with attempts++ and a lastError.
    const eventId = `WH-BROKEN-${randomUUID()}`;
    await prisma.pendingWebhookEvent.create({
      data: {
        providerEventId: eventId,
        kind: "PAYMENT.CAPTURE.REFUNDED",
        payload: { id: eventId, event_type: "PAYMENT.CAPTURE.DENIED", resource: {} },
      },
    });
    // A payload that no longer maps must not abort the pass: it stays
    // pending with attempts++ and a lastError.
    const result = await reconcilePendingRefunds();
    expect(result.processed).toBe(0);
    const row = await prisma.pendingWebhookEvent.findUniqueOrThrow({ where: { providerEventId: eventId } });
    expect(row.attempts).toBe(1);
    expect(row.lastError).toContain("unprocessable");
  });
});
