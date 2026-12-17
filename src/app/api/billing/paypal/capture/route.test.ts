/**
 * Stage 20 — the capture route must verify order ownership from the
 * SERVER-side OrderIntent BEFORE calling PayPal.
 *
 * The defect: capturePaypalOrder() (which charges the buyer) ran first, and
 * the owner check only happened afterwards, against the captured order's
 * custom_id — the caller's money was committed before the server confirmed
 * the order was theirs to capture.
 *
 * Now the owner is read from the OrderIntent (written by the order route at
 * order creation) BEFORE any PayPal call: a mismatch — including a legacy
 * order with no intent to verify against — answers 403 and never reaches
 * PayPal.
 *
 * capturePaypalOrder and auth are mocked (no PayPal API, no session);
 * everything between them — intent lookup, custom_id validation, frozen
 * amount matching, the grant, reconciliation — is the real production path.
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

const SCHEMA = `test_capture_route_${process.pid}_${randomUUID().slice(0, 8)}`;
const DATABASE_URL = `${TEST_DATABASE_URL}${TEST_DATABASE_URL.includes("?") ? "&" : "?"}schema=${SCHEMA}`;
process.env.DATABASE_URL = DATABASE_URL;
// The route refuses to run without PayPal config — provide a fake set.
process.env.PAYPAL_CLIENT_ID = "test-client";
process.env.PAYPAL_CLIENT_SECRET = "test-secret";
process.env.PAYPAL_WEBHOOK_ID = "test-webhook-id";

execSync("npx prisma migrate deploy", {
  // src/app/api/billing/paypal/capture -> repo root (six levels up)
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

const { capturePaypalOrder } = vi.hoisted(() => ({ capturePaypalOrder: vi.fn() }));
vi.mock("@/lib/billing/paypal", () => ({ capturePaypalOrder }));

// Spy on the grant boundary: the real implementation is called through
// (so the happy path still exercises the production grant), but the
// never-grant-Pro tests can assert completeProPurchase was never invoked.
const { completeProPurchase } = vi.hoisted(() => ({ completeProPurchase: vi.fn() }));
vi.mock("@/lib/billing/grant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/billing/grant")>();
  completeProPurchase.mockImplementation(actual.completeProPurchase);
  return { ...actual, completeProPurchase };
});

const { prisma } = await import("@/lib/prisma");
const { saveOrderIntent } = await import("@/lib/billing/intent");
const { POST } = await import("@/app/api/billing/paypal/capture/route");

let ownerId = "";
let otherId = "";

afterAll(async () => {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await prisma.$disconnect();
});

afterEach(async () => {
  capturePaypalOrder.mockReset();
  completeProPurchase.mockClear();
  await prisma.paymentIntent.deleteMany({});
  await prisma.payment.deleteMany({});
});

async function createTestUser(tag: string): Promise<string> {
  const user = await prisma.user.create({
    data: { email: `capture-${tag}-${randomUUID()}@test.local`, passwordHash: "test" },
    select: { id: true },
  });
  return user.id;
}

async function intentFor(userId: string, orderId: string): Promise<void> {
  await saveOrderIntent({
    provider: "paypal",
    providerOrderId: orderId,
    userId,
    plan: "PRO_MONTHLY",
    promoCode: null,
    expectedAmountCents: 900,
    expectedCurrency: "USD",
    basePeriodDays: 30,
    promoExtraDays: 0,
  });
}

function captureRequest(orderId: string): Request {
  return new Request("http://localhost/api/billing/paypal/capture", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ orderId }),
  });
}

describe("POST /api/billing/paypal/capture — ownership verified BEFORE PayPal", () => {
  it("rejects another user's order with 403 and never calls PayPal", async () => {
    ownerId = await createTestUser("owner");
    otherId = await createTestUser("other");
    CURRENT_USER.id = otherId;

    const orderId = `ORD-${randomUUID()}`;
    await intentFor(ownerId, orderId);

    const res = await POST(captureRequest(orderId));
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("ORDER_MISMATCH");

    // The charge must never have been attempted.
    expect(capturePaypalOrder).not.toHaveBeenCalled();
  });

  it("rejects a legacy order without an intent with 403 and never calls PayPal", async () => {
    ownerId = await createTestUser("owner");
    otherId = await createTestUser("other");
    CURRENT_USER.id = otherId;

    // No intent: an order created before OrderIntents existed cannot be
    // owner-verified, so it is refused rather than captured unverified.
    const orderId = `ORD-${randomUUID()}`;

    const res = await POST(captureRequest(orderId));
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("ORDER_MISMATCH");
    expect(capturePaypalOrder).not.toHaveBeenCalled();
  });

  it("lets the owner capture the order — grant runs end to end", async () => {
    ownerId = await createTestUser("owner");
    CURRENT_USER.id = ownerId;

    const orderId = `ORD-${randomUUID()}`;
    await intentFor(ownerId, orderId);
    capturePaypalOrder.mockResolvedValueOnce({
      status: "COMPLETED",
      orderId,
      captureId: "CAP-1",
      customId: JSON.stringify({ userId: ownerId, plan: "PRO_MONTHLY", promoCode: null }),
      amountCents: 900,
      currency: "USD",
    });

    const res = await POST(captureRequest(orderId));
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("GRANTED");

    expect(capturePaypalOrder).toHaveBeenCalledTimes(1);
    const payment = await prisma.payment.findUnique({ where: { providerOrderId: orderId } });
    expect(payment?.status).toBe("COMPLETED");
    const user = await prisma.user.findUnique({ where: { id: ownerId } });
    expect(user?.plan).toBe("PRO");
  });
});

describe("POST /api/billing/paypal/capture — a capture without currency never grants Pro (stage 21)", () => {
  it.each([
    ["absent currency_code", ""],
    ["empty currency_code", ""],
  ] as const)("captures with %s answer 402, keep the plan FREE, and never call completeProPurchase", async (_label, currency) => {
    ownerId = await createTestUser("owner");
    CURRENT_USER.id = ownerId;

    const orderId = `ORD-${randomUUID()}`;
    await intentFor(ownerId, orderId);
    // Both brief cases arrive at the route as currency "":
    // capturePaypalOrder coerces an ABSENT amount.currency_code to "" and
    // passes an EMPTY one through as "" (pinned in paypal.test.ts).
    capturePaypalOrder.mockResolvedValueOnce({
      status: "COMPLETED",
      orderId,
      captureId: "CAP-NO-CURRENCY",
      customId: JSON.stringify({ userId: ownerId, plan: "PRO_MONTHLY", promoCode: null }),
      amountCents: 900, // matches the frozen intent amount
      currency,
    });

    const res = await POST(captureRequest(orderId));
    expect(res.status).toBe(402);
    expect((await res.json()).error.code).toBe("PAYMENT_AMOUNT_MISMATCH");

    // Pro is NOT granted: the grant boundary was never reached and the plan stays FREE.
    expect(completeProPurchase).not.toHaveBeenCalled();
    const user = await prisma.user.findUnique({ where: { id: ownerId } });
    expect(user?.plan).toBe("FREE");
  });

  it("records the mismatch audit row with the actual empty currency — no \"USD\" substituted", async () => {
    ownerId = await createTestUser("owner");
    CURRENT_USER.id = ownerId;

    const orderId = `ORD-${randomUUID()}`;
    await intentFor(ownerId, orderId);
    capturePaypalOrder.mockResolvedValueOnce({
      status: "COMPLETED",
      orderId,
      captureId: "CAP-NO-CURRENCY-AUDIT",
      customId: JSON.stringify({ userId: ownerId, plan: "PRO_MONTHLY", promoCode: null }),
      amountCents: 900,
      currency: "",
    });

    const res = await POST(captureRequest(orderId));
    expect(res.status).toBe(402);

    // The MISMATCH payment row keeps the empty currency verbatim.
    const payment = await prisma.payment.findUnique({ where: { providerOrderId: orderId } });
    expect(payment?.status).toBe("MISMATCH");
    expect(payment?.currency).toBe("");

    // The audit entry records the same: actual empty captured currency
    // (scoped to this order so an earlier test's row cannot satisfy it).
    const audit = await prisma.auditLog.findFirst({
      where: {
        action: "PAYMENT_AMOUNT_MISMATCH",
        meta: { path: ["providerOrderId"], equals: orderId },
      },
    });
    expect(audit).not.toBeNull();
    expect((audit?.meta as Record<string, unknown>).capturedCurrency).toBe("");

    expect(completeProPurchase).not.toHaveBeenCalled();
  });
});
