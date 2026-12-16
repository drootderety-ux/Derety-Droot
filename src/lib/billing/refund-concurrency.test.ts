/**
 * Stage 14 integration tests (real PostgreSQL, schema-per-run like
 * grant.test.ts): the four refund-accounting fixes.
 *
 * 1. Zero-delta partial refund leaves access untouched (money fact + audit
 *    still recorded).
 * 2. The User-row FOR UPDATE lock precedes payment reads and idempotency —
 *    concurrent events of ONE payment serialize on fresh data.
 * 3. Every access-changing operation (purchase, refund, revoke) serializes
 *    on the same single User-row lock.
 * 4. Unprocessable refund payloads are recorded (PAYMENT_REFUND_UNPROCESSABLE),
 *    never a full-refund guess, never a silent drop.
 *
 * Requires TEST_DATABASE_URL (PostgreSQL 16). CI provides it as a service
 * container; locally start PostgreSQL 16 and pass the same URL.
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

const SCHEMA = `test_s14_${process.pid}_${randomUUID().slice(0, 8)}`;
const DATABASE_URL = `${TEST_DATABASE_URL}${TEST_DATABASE_URL.includes("?") ? "&" : "?"}schema=${SCHEMA}`;
process.env.DATABASE_URL = DATABASE_URL;
execSync("npx prisma migrate deploy", {
  cwd: path.join(import.meta.dirname, "../../.."),
  env: { ...process.env, DATABASE_URL },
  stdio: "pipe",
});

const { prisma } = await import("@/lib/prisma");
const {
  completeProPurchase,
  processRefundEvent,
  lockUserRow,
  recordRefundUnprocessable,
  resolveRefundOrderIdByCaptureId,
} = await import("@/lib/billing/grant");
const { mapPaypalEvent } = await import("@/lib/billing/webhook-event");

const NOW = new Date("2026-12-15T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const approx = (date: Date | null, days: number) =>
  date !== null && Math.abs(date.getTime() - (NOW.getTime() + days * DAY_MS)) < 60_000;

async function makeUser(): Promise<string> {
  const user = await prisma.user.create({ data: { email: `s14-${randomUUID().slice(0, 8)}@test`, passwordHash: "x" } });
  return user.id;
}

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

/** The revoke-pro route's transaction body (the route needs an admin session). */
async function revokePro(userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockUserRow(tx, userId);
    const target = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    await tx.user.update({ where: { id: userId }, data: { plan: "FREE", proUntil: null } });
    await tx.auditLog.create({
      data: { actorUserId: null, targetUserId: userId, action: "ADMIN_REVOKE_PRO", meta: { previousPlan: target.plan } },
    });
  });
}

beforeAll(async () => {
  // no shared fixtures — every test creates its own user
});

afterAll(async () => {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await prisma.$disconnect();
});

describe("fix 1 — zero-delta partial refund leaves access untouched", () => {
  it("$0.01 of a $9/30d purchase keeps plan PRO and proUntil, records the money fact + audit", async () => {
    const buyer = await makeUser();
    const order = `mock-${randomUUID()}`;
    const purchase = await completeProPurchase(intent({ userId: buyer, providerOrderId: order }));
    const proUntilBefore = purchase.proUntil!;

    const status = await processRefundEvent({
      providerOrderId: order,
      providerEventId: "WH-S14-ZD-1",
      amountCents: 1, // floor(30 * 1 / 900) = 0 days
      now: new Date(NOW.getTime() + 1000),
    });
    expect(status).toBe("REFUNDED");

    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("PRO");
    expect(user.proUntil).not.toBeNull();
    expect(approx(user.proUntil, 30)).toBe(true);
    expect(user.proUntil!.getTime()).toBe(proUntilBefore.getTime());

    const payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: order } });
    // The money fact is recorded, the payment is NOT fully refunded.
    expect(payment.status).toBe("COMPLETED");
    const meta = payment.meta as {
      refundedAmountCents?: number;
      removedDays?: number;
      refundEventIds?: string[];
      refundedAt?: string;
    };
    expect(meta.refundedAmountCents).toBe(1);
    expect(meta.removedDays).toBe(0);
    expect(meta.refundEventIds).toContain("WH-S14-ZD-1");
    expect(meta.refundedAt).toBeDefined();

    const audit = await prisma.auditLog.findFirst({
      where: { action: "PAYMENT_REFUNDED", meta: { path: ["providerEventId"], equals: "WH-S14-ZD-1" } },
    });
    expect(audit).not.toBeNull();
    const auditMeta = audit!.meta as { removedDays?: number; accessUnchanged?: boolean; amountCents?: number };
    expect(auditMeta.removedDays).toBe(0);
    expect(auditMeta.accessUnchanged).toBe(true);
    expect(auditMeta.amountCents).toBe(1);
  });
});

describe("fix 2 — user-row lock precedes payment reads and idempotency", () => {
  it("two DISTINCT partial refunds of ONE payment concurrently: cumulative days, no lost update", async () => {
    const buyer = await makeUser();
    const order = `mock-${randomUUID()}`;
    await completeProPurchase(intent({ userId: buyer, providerOrderId: order }));

    // $1 + $1 of a $9/30d purchase: cumulative floor = 6 days removed.
    const results = await Promise.all([
      processRefundEvent({ providerOrderId: order, providerEventId: "WH-S14-A", amountCents: 100, now: new Date(NOW.getTime() + 1000) }),
      processRefundEvent({ providerOrderId: order, providerEventId: "WH-S14-B", amountCents: 100, now: new Date(NOW.getTime() + 1000) }),
    ]);
    // Both distinct events process: each subtracts its own delta on fresh data.
    expect(results.every((status) => status === "REFUNDED")).toBe(true);

    const payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: order } });
    const meta = payment.meta as { refundedAmountCents?: number; removedDays?: number; refundEventIds?: string[] };
    expect(meta.removedDays).toBe(6);
    expect(meta.refundedAmountCents).toBe(200);
    expect(meta.refundEventIds).toEqual(expect.arrayContaining(["WH-S14-A", "WH-S14-B"]));
    expect(meta.refundEventIds).toHaveLength(2);
    expect(payment.status).toBe("COMPLETED"); // 200 < 900 — still partial

    // Access reduced exactly once by the total: 30 - 6 = 24 days.
    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("PRO");
    expect(approx(user.proUntil, 24)).toBe(true);
  });

  it("the SAME event delivered twice concurrently: exactly one subtraction", async () => {
    const buyer = await makeUser();
    const order = `mock-${randomUUID()}`;
    await completeProPurchase(intent({ userId: buyer, providerOrderId: order }));

    const results = await Promise.all([
      processRefundEvent({ providerOrderId: order, providerEventId: "WH-S14-REPLAY", amountCents: 100, now: new Date(NOW.getTime() + 1000) }),
      processRefundEvent({ providerOrderId: order, providerEventId: "WH-S14-REPLAY", amountCents: 100, now: new Date(NOW.getTime() + 1000) }),
    ]);
    // Either order — one processed, one short-circuited on fresh data.
    expect(results).toContain("REFUNDED");
    expect(results).toContain("ALREADY_PROCESSED");

    const payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: order } });
    const meta = payment.meta as { removedDays?: number; refundEventIds?: string[] };
    expect(meta.removedDays).toBe(3); // floor(30 * 100 / 900), once
    expect(meta.refundEventIds?.filter((id) => id === "WH-S14-REPLAY")).toHaveLength(1);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(approx(user.proUntil, 27)).toBe(true);
  });
});

describe("fix 3 — every access-changing operation serializes on the user-row lock", () => {
  it("a purchase concurrent with a refund of a DIFFERENT payment: neither effect is lost", async () => {
    const buyer = await makeUser();
    const firstOrder = `mock-${randomUUID()}`;
    await completeProPurchase(intent({ userId: buyer, providerOrderId: firstOrder }));

    // Purchase B stacks a second 30 days while A is fully refunded.
    const [purchase, refund] = await Promise.all([
      completeProPurchase(intent({ userId: buyer, providerOrderId: `mock-${randomUUID()}` })),
      processRefundEvent({
        providerOrderId: firstOrder,
        providerEventId: "WH-S14-CROSS",
        amountCents: 900,
        now: new Date(NOW.getTime() + 1000),
      }),
    ]);
    expect(purchase.status).toBe("GRANTED");
    expect(refund).toBe("REFUNDED");

    const refunded = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: firstOrder } });
    expect(refunded.status).toBe("REFUNDED");

    // Both orders converge: A's days removed, B's 30 days survive.
    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("PRO");
    expect(approx(user.proUntil, 30)).toBe(true);
  });

  it("two concurrent purchases of the same user: both periods stack", async () => {
    const buyer = await makeUser();
    const [first, second] = await Promise.all([
      completeProPurchase(intent({ userId: buyer })),
      completeProPurchase(intent({ userId: buyer })),
    ]);
    expect(first.status).toBe("GRANTED");
    expect(second.status).toBe("GRANTED");
    expect(await prisma.payment.count({ where: { userId: buyer, status: "COMPLETED" } })).toBe(2);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("PRO");
    expect(approx(user.proUntil, 60)).toBe(true); // 30 + 30, stacked
  });

  it("a revoke concurrent with a partial refund: a consistent final state, never a mix", async () => {
    const buyer = await makeUser();
    const order = `mock-${randomUUID()}`;
    await completeProPurchase(intent({ userId: buyer, providerOrderId: order }));

    // $4.50 of $9/30d = 15 days; revoke clears everything. Either the
    // revoke lands last (FREE/null) or the refund lands last (PRO/15d) —
    // both are consistent; FREE with a proUntil, or PRO with none, is not.
    await Promise.all([
      revokePro(buyer),
      processRefundEvent({ providerOrderId: order, providerEventId: "WH-S14-REV", amountCents: 450, now: new Date(NOW.getTime() + 1000) }),
    ]);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    const refundLast = user.plan === "PRO" && approx(user.proUntil, 15);
    const revokeLast = user.plan === "FREE" && user.proUntil === null;
    expect(refundLast || revokeLast).toBe(true);
  });
});

describe("fix 4 — unprocessable refund payloads are recorded, never guessed", () => {
  it("a refund payload without an amount maps to null and is audited, access untouched", async () => {
    const buyer = await makeUser();
    const order = `mock-${randomUUID()}`;
    await completeProPurchase(intent({ userId: buyer, providerOrderId: order }));
    const userBefore = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });

    const payload = {
      id: "WH-S14-NOAMT",
      event_type: "PAYMENT.CAPTURE.REFUNDED",
      resource: { id: "REFUND-NOAMT", supplementary_data: { related_ids: { order_id: order } } },
    };
    const mapped = mapPaypalEvent(payload);
    expect(mapped.kind).toBe("CAPTURE_REFUNDED");
    if (mapped.kind !== "CAPTURE_REFUNDED") return;

    // The webhook route's branch for a missing amount: record + 2xx, never
    // processRefundEvent with an inferred value.
    expect(mapped.amountCents).toBeNull();
    await recordRefundUnprocessable({
      eventId: mapped.eventId,
      refundId: mapped.refundId,
      orderId: mapped.orderId,
      captureId: mapped.captureId,
      reason: "missing amount",
    });

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "PAYMENT_REFUND_UNPROCESSABLE", meta: { path: ["eventId"], equals: "WH-S14-NOAMT" } },
    });
    const meta = audit.meta as { reason?: string; refundId?: string };
    expect(meta.reason).toBe("missing amount");
    expect(meta.refundId).toBe("REFUND-NOAMT");

    const userAfter = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(userAfter.plan).toBe("PRO");
    expect(userAfter.proUntil!.getTime()).toBe(userBefore.proUntil!.getTime());
  });

  it("a refund payload without an order id is audited with the reason, 2xx-handled, no crash", async () => {
    const payload = {
      id: "WH-S14-NOORDER",
      event_type: "PAYMENT.CAPTURE.REFUNDED",
      resource: { id: "REFUND-NOORDER", amount: { value: "5.00", currency_code: "USD" } },
    };
    const mapped = mapPaypalEvent(payload);
    expect(mapped.kind).toBe("CAPTURE_REFUNDED");
    if (mapped.kind !== "CAPTURE_REFUNDED") return;
    expect(mapped.orderId).toBeNull();

    await recordRefundUnprocessable({
      eventId: mapped.eventId,
      refundId: mapped.refundId,
      orderId: mapped.orderId,
      captureId: mapped.captureId,
      reason: "missing order id",
    });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "PAYMENT_REFUND_UNPROCESSABLE", meta: { path: ["eventId"], equals: "WH-S14-NOORDER" } },
    });
    expect((audit.meta as { reason?: string }).reason).toBe("missing order id");
  });

  it("resolves the payment by capture id when the payload omits the order id (fallback)", async () => {
    const buyer = await makeUser();
    // Capture-route grants store the PayPal capture id in providerEventId.
    const result = await completeProPurchase(
      intent({ userId: buyer, provider: "paypal", providerEventId: "CAP-S14-FALLBACK" })
    );
    const resolved = await resolveRefundOrderIdByCaptureId("CAP-S14-FALLBACK");
    expect(resolved).toBe(result.payment.providerOrderId);
    expect(await resolveRefundOrderIdByCaptureId("CAP-S14-UNKNOWN")).toBeNull();
  });

  it("a realistic Sandbox-shaped refund (amount + related_ids.order_id) still processes normally", async () => {
    const buyer = await makeUser();
    const order = `mock-${randomUUID()}`;
    await completeProPurchase(intent({ userId: buyer, providerOrderId: order }));

    const sandboxPayload = {
      id: "WH-S14-SB",
      event_type: "PAYMENT.CAPTURE.REFUNDED",
      resource: {
        id: "4R9810M554X",
        status: "COMPLETED",
        amount: { value: "9.00", currency_code: "USD" },
        supplementary_data: { related_ids: { order_id: order, capture_id: "8SS60826HT082593F" } },
        links: [{ href: `https://api-m.sandbox.paypal.com/v2/payments/captures/8SS60826HT082593F`, rel: "up", method: "GET" }],
      },
    };
    const mapped = mapPaypalEvent(sandboxPayload);
    expect(mapped.kind).toBe("CAPTURE_REFUNDED");
    if (mapped.kind !== "CAPTURE_REFUNDED") return;
    expect(mapped.amountCents).toBe(900);
    expect(mapped.orderId).toBe(order);
    if (mapped.amountCents === null || mapped.orderId === null) return; // narrowed above

    const status = await processRefundEvent({
      providerOrderId: mapped.orderId,
      providerEventId: mapped.eventId,
      amountCents: mapped.amountCents,
      now: new Date(NOW.getTime() + 1000),
    });
    expect(status).toBe("REFUNDED");

    const payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: order } });
    expect(payment.status).toBe("REFUNDED");
    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer } });
    expect(user.plan).toBe("FREE");
  });
});
