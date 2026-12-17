/**
 * Stage 15 — the webhook route's answer contract for a refund that races
 * ahead of its payment row, against a real PostgreSQL database.
 *
 * The defect: processRefundEvent returned PAYMENT_NOT_FOUND and the route
 * answered 2xx handled:true — PayPal stopped retrying and the refund was
 * lost forever. Now the route must queue the event and answer non-2xx, and
 * a later capture webhook must reconcile the queued event end to end.
 *
 * verifyWebhookSignature and auth are mocked (no PayPal API, no session);
 * everything between them — mapping, queueing, granting, reconciliation —
 * is the real production path.
 *
 * Requires TEST_DATABASE_URL (PostgreSQL 16). See README "Running the tests".
 */
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import path from "node:path";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is required (PostgreSQL). See README \"Running the tests\".");
}

const SCHEMA = `test_refund_route_${process.pid}_${randomUUID().slice(0, 8)}`;
const DATABASE_URL = `${TEST_DATABASE_URL}${TEST_DATABASE_URL.includes("?") ? "&" : "?"}schema=${SCHEMA}`;
process.env.DATABASE_URL = DATABASE_URL;
// The route refuses to run without PayPal config — provide a fake set.
process.env.PAYPAL_CLIENT_ID = "test-client";
process.env.PAYPAL_CLIENT_SECRET = "test-secret";
process.env.PAYPAL_WEBHOOK_ID = "test-webhook-id";

execSync("npx prisma migrate deploy", {
  // src/app/api/billing/paypal/webhook -> repo root (six levels up)
  cwd: path.join(import.meta.dirname, "../../../../../.."),
  env: { ...process.env, DATABASE_URL },
  stdio: "pipe",
});

vi.mock("@/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/billing/paypal", () => ({
  verifyWebhookSignature: async () => true,
}));

const { prisma } = await import("@/lib/prisma");
const { POST } = await import("@/app/api/billing/paypal/webhook/route");

afterAll(async () => {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await prisma.$disconnect();
});

function webhookRequest(body: unknown): Request {
  return new Request("http://localhost/api/billing/paypal/webhook", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function refundBody(eventId: string, orderId: string, value = "9.00"): unknown {
  return {
    id: eventId,
    event_type: "PAYMENT.CAPTURE.REFUNDED",
    resource: {
      id: `REF-${eventId}`,
      amount: { value, currency_code: "USD" },
      supplementary_data: { related_ids: { order_id: orderId } },
    },
  };
}

describe("POST /api/billing/paypal/webhook — refund before payment", () => {
  it("answers non-2xx and queues the event when the payment does not exist yet", async () => {
    const orderId = `mock-${randomUUID()}`;
    const eventId = `WH-ROUTE-${randomUUID()}`;

    const res = await POST(webhookRequest(refundBody(eventId, orderId)));
    expect(res.status).toBe(404); // non-2xx: PayPal's retry schedule redelivers too
    const body = (await res.json()) as { received: boolean; handled: boolean; pending: boolean };
    expect(body).toMatchObject({ received: true, handled: false, pending: true });

    const row = await prisma.pendingWebhookEvent.findUniqueOrThrow({ where: { providerEventId: eventId } });
    expect(row.processedAt).toBeNull();
    expect(row.orderId).toBe(orderId);
    expect(row.amountCents).toBe(900);
    // The raw verified body is stored for reprocessing.
    expect((row.payload as { id?: string }).id).toBe(eventId);

    // A replayed delivery must not create a second row.
    const replay = await POST(webhookRequest(refundBody(eventId, orderId)));
    expect(replay.status).toBe(404);
    expect(await prisma.pendingWebhookEvent.count({ where: { providerEventId: eventId } })).toBe(1);
  });

  it("the capture webhook reconciles a queued refund end to end", async () => {
    const buyer = await prisma.user.create({
      data: { email: `route-buyer-${randomUUID().slice(0, 8)}@test`, passwordHash: "x" },
    });
    const orderId = `mock-${randomUUID()}`;
    const refundEventId = `WH-ROUTE-RACE-${randomUUID()}`;
    const captureEventId = `WH-ROUTE-CAPTURE-${randomUUID()}`;

    // 1. The refund event races in first: queued, answered 404.
    const refundRes = await POST(webhookRequest(refundBody(refundEventId, orderId)));
    expect(refundRes.status).toBe(404);

    // 2. The capture webhook completes the purchase — and must reconcile
    // the queued refund in the same pass.
    const captureRes = await POST(
      webhookRequest({
        id: captureEventId,
        event_type: "PAYMENT.CAPTURE.COMPLETED",
        resource: {
          id: `CAPTURE-${randomUUID()}`,
          amount: { value: "9.00", currency_code: "USD" },
          custom_id: JSON.stringify({ userId: buyer.id, plan: "PRO_MONTHLY", promoCode: null }),
          supplementary_data: { related_ids: { order_id: orderId } },
        },
      })
    );
    expect(captureRes.status).toBe(200);
    const captureBody = (await captureRes.json()) as { handled: boolean };
    expect(captureBody.handled).toBe(true);

    // The queued refund was processed: the payment is REFUNDED, the event id
    // is on record exactly once, and the user is back to FREE.
    const payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: orderId } });
    expect(payment.status).toBe("REFUNDED");
    const meta = payment.meta as { refundEventIds?: string[] };
    expect(meta.refundEventIds).toEqual([refundEventId]);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer.id } });
    expect(user.plan).toBe("FREE");
    expect(user.proUntil).toBeNull();

    const row = await prisma.pendingWebhookEvent.findUniqueOrThrow({ where: { providerEventId: refundEventId } });
    expect(row.processedAt).not.toBeNull();
  });

  it("still answers 2xx handled:true for a refund against an existing payment", async () => {
    const buyer = await prisma.user.create({
      data: { email: `route-normal-${randomUUID().slice(0, 8)}@test`, passwordHash: "x" },
    });
    const orderId = `mock-${randomUUID()}`;
    const captureEventId = `WH-ROUTE-CAP-${randomUUID()}`;

    // A normal capture first.
    const captureRes = await POST(
      webhookRequest({
        id: captureEventId,
        event_type: "PAYMENT.CAPTURE.COMPLETED",
        resource: {
          id: `CAPTURE-${randomUUID()}`,
          amount: { value: "9.00", currency_code: "USD" },
          custom_id: JSON.stringify({ userId: buyer.id, plan: "PRO_MONTHLY", promoCode: null }),
          supplementary_data: { related_ids: { order_id: orderId } },
        },
      })
    );
    expect(captureRes.status).toBe(200);

    // A refund for the now-existing payment: processed inline, 2xx.
    const refundRes = await POST(webhookRequest(refundBody(`WH-ROUTE-NORMAL-${randomUUID()}`, orderId)));
    expect(refundRes.status).toBe(200);
    const handledBody = (await refundRes.json()) as { handled: boolean };
    expect(handledBody.handled).toBe(true);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: buyer.id } });
    expect(user.plan).toBe("FREE");
    expect(user.proUntil).toBeNull();
  });
});
