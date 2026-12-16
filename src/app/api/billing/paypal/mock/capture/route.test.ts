/**
 * Stage 20 — the mock capture route must be dead in production, server-side.
 *
 * The defect: the route was gated only by PAYPAL_MOCK=1 — a stray
 * `PAYPAL_MOCK=1` in a production environment handed out Pro with no
 * payment at all. Now isMockBillingEnabled() returns false whenever
 * NODE_ENV === "production", so the route answers 404 and grants nothing
 * even with the flag set; in dev/test/smoke it works exactly as before.
 *
 * Only auth is mocked (no session); the grant itself is the real
 * production path against PostgreSQL, so "grants nothing" is verified by
 * the absence of a payment row, not by a mock assertion.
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

const SCHEMA = `test_mock_route_${process.pid}_${randomUUID().slice(0, 8)}`;
const DATABASE_URL = `${TEST_DATABASE_URL}${TEST_DATABASE_URL.includes("?") ? "&" : "?"}schema=${SCHEMA}`;
process.env.DATABASE_URL = DATABASE_URL;
// PAYPAL_MOCK is set per test; the route reads the flag at request time.
process.env.PAYPAL_MOCK = "1";

execSync("npx prisma migrate deploy", {
  // src/app/api/billing/paypal/mock/capture -> repo root (seven levels up)
  cwd: path.join(import.meta.dirname, "../../../../../../.."),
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

const { prisma } = await import("@/lib/prisma");
const { POST } = await import("@/app/api/billing/paypal/mock/capture/route");

let userId = "";

afterAll(async () => {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await prisma.$disconnect();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await prisma.payment.deleteMany({});
  await prisma.user.deleteMany({});
});

async function createTestUser(): Promise<string> {
  const user = await prisma.user.create({
    data: { email: `mock-${randomUUID()}@test.local`, passwordHash: "test" },
    select: { id: true },
  });
  return user.id;
}

function mockCaptureRequest(): Request {
  return new Request("http://localhost/api/billing/paypal/mock/capture", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ plan: "PRO_MONTHLY" }),
  });
}

describe("POST /api/billing/paypal/mock/capture — production ban", () => {
  it("answers 404 and grants NOTHING in production even with PAYPAL_MOCK=1", async () => {
    userId = await createTestUser();
    CURRENT_USER.id = userId;
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PAYPAL_MOCK", "1");

    const res = await POST(mockCaptureRequest());
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("NOT_FOUND");

    // No payment, no Pro — the "grant" is verified against the real DB.
    expect(await prisma.payment.count({ where: { userId } })).toBe(0);
    const user = await prisma.user.findUnique({ where: { id: userId } });
    expect(user?.plan).toBe("FREE");
    expect(user?.proUntil).toBeNull();
  });

  it("still grants Pro outside production with PAYPAL_MOCK=1 (unchanged)", async () => {
    userId = await createTestUser();
    CURRENT_USER.id = userId;
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("PAYPAL_MOCK", "1");

    const res = await POST(mockCaptureRequest());
    expect(res.status).toBe(200);
    expect((await res.json()).plan).toBe("PRO_MONTHLY");

    const payment = await prisma.payment.findFirst({ where: { userId } });
    expect(payment?.provider).toBe("mock");
    expect(payment?.status).toBe("COMPLETED");
    const user = await prisma.user.findUnique({ where: { id: userId } });
    expect(user?.plan).toBe("PRO");
  });
});
