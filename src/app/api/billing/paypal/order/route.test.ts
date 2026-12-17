/**
 * Stage 20 — the order route must require a FULL PayPal config before it
 * creates an order: without PAYPAL_WEBHOOK_ID refund events for the order
 * could never be processed (the webhook route answers 503), so the buyer
 * could pay for a purchase whose refunds would silently go nowhere.
 *
 * The defect: getPaypalConfig() returned a config with webhookId: "" and the
 * route only demanded clientId + clientSecret — the order was created, the
 * buyer could pay, and the refund automation was dead on arrival.
 *
 * createPaypalOrder and auth are mocked (no PayPal API, no session);
 * config resolution, pricing, and the OrderIntent write are the real
 * production path.
 *
 * Requires TEST_DATABASE_URL (PostgreSQL). See README "Running the tests".
 */
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import path from "node:path";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is required (PostgreSQL). See README \"Running the tests\".");
}

const SCHEMA = `test_order_route_${process.pid}_${randomUUID().slice(0, 8)}`;
const DATABASE_URL = `${TEST_DATABASE_URL}${TEST_DATABASE_URL.includes("?") ? "&" : "?"}schema=${SCHEMA}`;
process.env.DATABASE_URL = DATABASE_URL;
// A complete fake credential set; individual tests override PAYPAL_WEBHOOK_ID.
process.env.PAYPAL_CLIENT_ID = "test-client";
process.env.PAYPAL_CLIENT_SECRET = "test-secret";
process.env.PAYPAL_WEBHOOK_ID = "test-webhook-id";

execSync("npx prisma migrate deploy", {
  // src/app/api/billing/paypal/order -> repo root (six levels up)
  cwd: path.join(import.meta.dirname, "../../../../../.."),
  env: { ...process.env, DATABASE_URL },
  stdio: "pipe",
});

const CURRENT_USER = vi.hoisted(() => ({ id: "placeholder" }));
// next-auth's env.js imports next/server, which Vitest cannot resolve —
// the auth module is mocked away in every route test (same as the webhook
// route test); requireUserId itself is overridden below.
vi.mock("@/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    requireUserId: async () => ({ userId: CURRENT_USER.id }),
  };
});

const { createPaypalOrder } = vi.hoisted(() => ({ createPaypalOrder: vi.fn() }));
vi.mock("@/lib/billing/paypal", () => ({ createPaypalOrder }));

const { prisma } = await import("@/lib/prisma");
const { POST } = await import("@/app/api/billing/paypal/order/route");

let userId: string;

afterAll(async () => {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await prisma.$disconnect();
});

afterEach(async () => {
  process.env.PAYPAL_WEBHOOK_ID = "test-webhook-id";
  createPaypalOrder.mockReset();
  await prisma.paymentIntent.deleteMany({});
});

function orderRequest(): Request {
  return new Request("http://localhost/api/billing/paypal/order", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ plan: "PRO_MONTHLY" }),
  });
}

async function createTestUser(): Promise<string> {
  const user = await prisma.user.create({
    data: { email: `order-${randomUUID()}@test.local`, passwordHash: "test" },
    select: { id: true },
  });
  return user.id;
}

describe("POST /api/billing/paypal/order — full config required", () => {
  it("refuses to create an order without PAYPAL_WEBHOOK_ID (503, no PayPal call)", async () => {
    userId = await createTestUser();
    CURRENT_USER.id = userId;

    delete process.env.PAYPAL_WEBHOOK_ID;

    const res = await POST(orderRequest());
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("BILLING_NOT_CONFIGURED");

    // The order must not exist on the PayPal side either.
    expect(createPaypalOrder).not.toHaveBeenCalled();
    expect(await prisma.paymentIntent.count()).toBe(0);
  });

  it("creates the order and its frozen intent with a webhook ID present", async () => {
    userId = await createTestUser();
    CURRENT_USER.id = userId;

    const orderId = `ORD-${randomUUID()}`;
    createPaypalOrder.mockResolvedValueOnce({ orderId });

    const res = await POST(orderRequest());
    expect(res.status).toBe(200);
    expect((await res.json()).orderId).toBe(orderId);
    expect(createPaypalOrder).toHaveBeenCalledTimes(1);

    const intent = await prisma.paymentIntent.findUnique({ where: { providerOrderId: orderId } });
    expect(intent).not.toBeNull();
    expect(intent?.userId).toBe(userId);
    expect(intent?.plan).toBe("PRO_MONTHLY");
  });
});
