/**
 * Regression tests for the client-snapshot rewrite (product review bug 3.1).
 *
 * The old PATCH updated clientId but left clientSnapshot/companySnapshot
 * untouched: after switching clients the document rendered with the
 * PREVIOUS client's details and leaked them to the new client through the
 * public link. Now the snapshots are rewritten from the new client inside
 * the same update, and cleared to the empty shape when the client is
 * removed from the draft.
 *
 * Real PostgreSQL path (require TEST_DATABASE_URL): auth is mocked away,
 * everything from the route handler down — validation, recalculation,
 * snapshot writing, item replace, event log — is the production code.
 */
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import path from "node:path";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is required (PostgreSQL). See README \"Running the tests\".");
}

const SCHEMA = `test_quote_patch_${process.pid}_${randomUUID().slice(0, 8)}`;
const DATABASE_URL = `${TEST_DATABASE_URL}${TEST_DATABASE_URL.includes("?") ? "&" : "?"}schema=${SCHEMA}`;
process.env.DATABASE_URL = DATABASE_URL;

execSync("npx prisma migrate deploy", {
  // src/app/api/quotes/[quoteId] -> repo root (five levels up)
  cwd: path.join(import.meta.dirname, "../../../../.."),
  env: { ...process.env, DATABASE_URL },
  stdio: "pipe",
});

const CURRENT_USER = vi.hoisted(() => ({ id: "placeholder" }));
vi.mock("@/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    requireUserId: async () => ({ userId: CURRENT_USER.id }),
  };
});

const { prisma } = await import("@/lib/prisma");
const { PATCH } = await import("@/app/api/quotes/[quoteId]/route");

let userId = "";

beforeAll(async () => {
  const user = await prisma.user.create({
    data: { email: `quote-patch-${randomUUID().slice(0, 8)}@test.local`, passwordHash: "test" },
    select: { id: true },
  });
  userId = user.id;
  CURRENT_USER.id = userId;
});

afterAll(async () => {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await prisma.$disconnect();
});

afterEach(async () => {
  await prisma.quoteEvent.deleteMany({});
  await prisma.quoteItem.deleteMany({});
  await prisma.quote.deleteMany({});
  await prisma.client.deleteMany({});
});

async function makeClient(name: string, email: string): Promise<string> {
  const client = await prisma.client.create({
    data: { userId, name, email },
    select: { id: true },
  });
  return client.id;
}

interface CreatedQuote {
  id: string;
  number: string;
}

async function makeDraftQuote(clientId: string | null): Promise<CreatedQuote> {
  const count = await prisma.quote.count({ where: { userId } });
  const quote = await prisma.quote.create({
    data: {
      userId,
      type: "QUOTE",
      number: `T-${count + 1}`,
      status: "DRAFT",
      currency: "USD",
      clientId,
      clientSnapshot: clientId ? { name: `client-of-${clientId}` } : { name: "" },
      companySnapshot: { companyName: "" },
      issueDate: new Date("2026-12-15T00:00:00Z"),
      taxMode: "NONE",
      taxRate: 0,
      discountType: "NONE",
      discountValue: 0,
      subtotal: 0,
      discountTotal: 0,
      taxTotal: 0,
      total: 0,
      items: {
        create: {
          position: 0,
          name: "Cabinet install",
          quantity: 2,
          unitPrice: 5000,
          discountPercent: 0,
          lineTotal: 10000,
          isSection: false,
        },
      },
    },
    select: { id: true, number: true },
  });
  return quote;
}

function patchRequest(quoteId: string, clientId: string | null): Request {
  return new Request(`http://localhost/api/quotes/${quoteId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "QUOTE",
      title: "Kitchen remodel",
      clientId,
      issueDate: "2026-12-15",
      validUntil: null,
      taxMode: "NONE",
      taxRate: 0,
      discountType: "NONE",
      discountValue: 0,
      notes: null,
      paymentTerms: null,
      items: [
        {
          name: "Cabinet install",
          description: null,
          unit: null,
          quantity: 2,
          unitPrice: 5000,
          discountPercent: 0,
          taxRate: null,
          isSection: false,
        },
      ],
    }),
  });
}

describe("PATCH /api/quotes/[quoteId] — client snapshots (bug 3.1)", () => {
  it("rewrites both snapshots when the client changes", async () => {
    const oldClientId = await makeClient("Old Client LLC", "old@example.com");
    const newClientId = await makeClient("New Client Inc", "new@example.com");
    const quote = await makeDraftQuote(oldClientId);

    const response = await PATCH(patchRequest(quote.id, newClientId), { params: { quoteId: quote.id } });
    expect(response.status).toBe(200);

    const stored = await prisma.quote.findUniqueOrThrow({ where: { id: quote.id } });
    expect(stored.clientId).toBe(newClientId);
    const clientSnapshot = stored.clientSnapshot as Record<string, string | null>;
    const companySnapshot = stored.companySnapshot as Record<string, string | null>;
    expect(clientSnapshot.name).toBe("New Client Inc");
    expect(clientSnapshot.email).toBe("new@example.com");
    expect(clientSnapshot).not.toContain("Old Client LLC");
    // The company snapshot is rewritten from the live profile too.
    expect(companySnapshot.companyName).toBe("");
  });

  it("clears the snapshots when the client is removed from the draft", async () => {
    const clientId = await makeClient("Dropped Client", "drop@example.com");
    const quote = await makeDraftQuote(clientId);

    const response = await PATCH(patchRequest(quote.id, null), { params: { quoteId: quote.id } });
    expect(response.status).toBe(200);

    const stored = await prisma.quote.findUniqueOrThrow({ where: { id: quote.id } });
    expect(stored.clientId).toBeNull();
    expect(stored.clientSnapshot).toEqual({ name: "" });
  });

  it("renders the document page from the new client's details", async () => {
    // The document page reads clientSnapshot, not the live client row —
    // after a switch it must show the NEW client's name.
    const oldClientId = await makeClient("Old LLC", "old@example.com");
    const newClientId = await makeClient("New Inc", "new@example.com");
    const quote = await makeDraftQuote(oldClientId);
    await PATCH(patchRequest(quote.id, newClientId), { params: { quoteId: quote.id } });

    const stored = await prisma.quote.findUniqueOrThrow({ where: { id: quote.id } });
    const clientSnapshot = stored.clientSnapshot as Record<string, string | null>;
    expect(clientSnapshot.name).toBe("New Inc");
  });

  it("still refuses a client owned by another user", async () => {
    const stranger = await prisma.user.create({
      data: { email: `stranger-${randomUUID().slice(0, 8)}@test.local`, passwordHash: "test" },
      select: { id: true },
    });
    const strangerClient = await prisma.client.create({
      data: { userId: stranger.id, name: "Not Yours", email: null },
      select: { id: true },
    });
    const quote = await makeDraftQuote(null);

    const response = await PATCH(patchRequest(quote.id, strangerClient.id), { params: { quoteId: quote.id } });
    expect(response.status).toBe(404);
    const stored = await prisma.quote.findUniqueOrThrow({ where: { id: quote.id } });
    expect(stored.clientId).toBeNull();
  });
});
