/**
 * QQ-006 regression tests: creating a share link must NOT move DRAFT → SENT
 * (the old bug — share/route.ts flipped status + sentAt + SENT event on link
 * creation), the explicit send action is the only DRAFT → SENT path, and
 * re-opening the share window never fabricates SENT history.
 *
 * QQ-004 is covered indirectly here (the force-save gate lives in the
 * editor; its pure rule is unit-tested in quote-form.test.ts) and by the
 * route contract: share refuses nothing, so the editor gate is the guard.
 *
 * Real PostgreSQL (the repo's route-test pattern): a per-run schema is
 * created and dropped inside it. Requires TEST_DATABASE_URL.
 */
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import path from "node:path";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL is required (PostgreSQL). See README \"Running the tests\".");
}

const SCHEMA = `test_send_share_${process.pid}_${randomUUID().slice(0, 8)}`;
const DATABASE_URL = `${TEST_DATABASE_URL}${TEST_DATABASE_URL.includes("?") ? "&" : "?"}schema=${SCHEMA}`;
process.env.DATABASE_URL = DATABASE_URL;

execSync("npx prisma migrate deploy", {
  cwd: path.join(import.meta.dirname, "../../../../../.."),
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
const { POST: shareRoute } = await import("@/app/api/quotes/[quoteId]/share/route");
const { POST: sendRoute } = await import("@/app/api/quotes/[quoteId]/send/route");
const { POST: reopenRoute } = await import("@/app/api/quotes/[quoteId]/reopen/route");

const NOW = new Date("2026-12-15T12:00:00Z");

let userId: string;

afterAll(async () => {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await prisma.$disconnect();
});

// Rows only: the user is created per describe in beforeAll and dropped with
// the schema — deleting it per-test orphans every later makeDraft() call.
afterEach(async () => {
  await prisma.quoteEvent.deleteMany({});
  await prisma.quote.deleteMany({});
});

async function makeDraft(opts: { publicEnabled?: boolean } = {}) {
  return prisma.quote.create({
    data: {
      userId,
      type: "QUOTE",
      number: `T-${randomUUID().slice(0, 6)}`,
      status: "DRAFT",
      clientSnapshot: { name: "Test Client" },
      companySnapshot: { companyName: "Test Co" },
      issueDate: NOW,
      currency: "USD",
      taxMode: "NONE",
      taxRate: 0,
      subtotal: 0,
      discountTotal: 0,
      taxTotal: 0,
      total: 0,
      ...(opts.publicEnabled ? { publicToken: `tok-${randomUUID()}`, publicEnabled: true } : {}),
    },
  });
}

function shareRequest(quoteId: string): Request {
  return new Request(`http://localhost/api/quotes/${quoteId}/share`, { method: "POST" });
}

function sendRequest(quoteId: string): Request {
  return new Request(`http://localhost/api/quotes/${quoteId}/send`, { method: "POST" });
}

describe("POST share — sharing is not sending (QQ-006)", () => {
  beforeAll(async () => {
    const user = await prisma.user.create({ data: { email: `share-${randomUUID()}@test`, passwordHash: "x" } });
    userId = user.id;
    CURRENT_USER.id = userId;
  });

  it("creating a link leaves a DRAFT as DRAFT — no status flip, no sentAt, no SENT event", async () => {
    const quote = await makeDraft();

    const res = await shareRoute(shareRequest(quote.id), { params: { quoteId: quote.id } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("DRAFT");

    const stored = await prisma.quote.findUniqueOrThrow({ where: { id: quote.id } });
    expect(stored.status).toBe("DRAFT");
    expect(stored.sentAt).toBeNull();
    expect(stored.publicEnabled).toBe(true);
    expect(stored.publicToken).toBe(body.publicToken);

    const events = await prisma.quoteEvent.findMany({ where: { quoteId: quote.id } });
    // One SHARED event on first publish — never a SENT event.
    expect(events.map((e) => e.type)).toEqual(["SHARED"]);
  });

  it("re-sharing (opening the window again) creates no duplicate SHARED events", async () => {
    const quote = await makeDraft();

    await shareRoute(shareRequest(quote.id), { params: { quoteId: quote.id } });
    await shareRoute(shareRequest(quote.id), { params: { quoteId: quote.id } });
    await shareRoute(shareRequest(quote.id), { params: { quoteId: quote.id } });

    const events = await prisma.quoteEvent.findMany({ where: { quoteId: quote.id } });
    expect(events.map((e) => e.type)).toEqual(["SHARED"]);
    const stored = await prisma.quote.findUniqueOrThrow({ where: { id: quote.id } });
    expect(stored.status).toBe("DRAFT");
  });

  it("the same token is kept across re-shares so the link never changes", async () => {
    const quote = await makeDraft();
    const first = await shareRoute(shareRequest(quote.id), { params: { quoteId: quote.id } });
    const second = await shareRoute(shareRequest(quote.id), { params: { quoteId: quote.id } });
    expect((await first.json()).publicToken).toBe((await second.json()).publicToken);
  });

  it("a decided document keeps its status when the link is re-shared", async () => {
    const quote = await makeDraft();
    await prisma.quote.update({
      where: { id: quote.id },
      data: { status: "APPROVED", decidedAt: NOW, decisionByName: "Client" },
    });

    const res = await shareRoute(shareRequest(quote.id), { params: { quoteId: quote.id } });
    expect(res.status).toBe(200);
    const stored = await prisma.quote.findUniqueOrThrow({ where: { id: quote.id } });
    expect(stored.status).toBe("APPROVED");
    // The link was not live before, so exactly one SHARED event — and the
    // decided status is untouched (only reopen resets it).
    const events = await prisma.quoteEvent.findMany({ where: { quoteId: quote.id } });
    expect(events.map((e) => e.type)).toEqual(["SHARED"]);
  });
});

describe("POST send — the explicit DRAFT → SENT action (QQ-006)", () => {
  beforeAll(async () => {
    const user = await prisma.user.create({ data: { email: `send2-${randomUUID()}@test`, passwordHash: "x" } });
    userId = user.id;
    CURRENT_USER.id = userId;
  });

  it("marks a DRAFT as SENT with sentAt and a single SENT event", async () => {
    const quote = await makeDraft();

    const res = await sendRoute(sendRequest(quote.id), { params: { quoteId: quote.id } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "SENT", alreadySent: false });

    const stored = await prisma.quote.findUniqueOrThrow({ where: { id: quote.id } });
    expect(stored.status).toBe("SENT");
    expect(stored.sentAt).not.toBeNull();
    const events = await prisma.quoteEvent.findMany({ where: { quoteId: quote.id } });
    expect(events.map((e) => e.type)).toEqual(["SENT"]);
  });

  it("a parallel send flips the document once — one event, one sentAt (atomic gate)", async () => {
    const quote = await makeDraft();
    // 10 parallel sends: exactly one may win the DRAFT → SENT flip.
    const results = await Promise.all(
      Array.from({ length: 10 }, () => sendRoute(sendRequest(quote.id), { params: { quoteId: quote.id } }))
    );
    for (const res of results) expect(res.status).toBe(200);

    const events = await prisma.quoteEvent.findMany({ where: { quoteId: quote.id, type: "SENT" } });
    expect(events).toHaveLength(1);

    const stored = await prisma.quote.findUniqueOrThrow({ where: { id: quote.id } });
    expect(stored.status).toBe("SENT");
    expect(stored.sentAt).not.toBeNull();
  });

  it("re-sending an already-SENT document is a no-op with no duplicate event", async () => {
    const quote = await makeDraft();
    await sendRoute(sendRequest(quote.id), { params: { quoteId: quote.id } });

    const res = await sendRoute(sendRequest(quote.id), { params: { quoteId: quote.id } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "SENT", alreadySent: true });

    const events = await prisma.quoteEvent.findMany({ where: { quoteId: quote.id } });
    expect(events).toHaveLength(1);
  });

  it("refuses to send a decided document (409)", async () => {
    const quote = await makeDraft();
    await prisma.quote.update({
      where: { id: quote.id },
      data: { status: "APPROVED", decidedAt: NOW, decisionByName: "Client" },
    });

    const res = await sendRoute(sendRequest(quote.id), { params: { quoteId: quote.id } });
    expect(res.status).toBe(409);
  });

  it("reopen still works after a send: APPROVED → SENT keeps the flow compatible", async () => {
    const quote = await makeDraft();
    await sendRoute(sendRequest(quote.id), { params: { quoteId: quote.id } });
    await prisma.quote.update({
      where: { id: quote.id },
      data: { status: "APPROVED", decidedAt: NOW, decisionByName: "Client" },
    });

    const res = await reopenRoute(new Request(`http://localhost/api/quotes/${quote.id}/reopen`, { method: "POST" }), {
      params: { quoteId: quote.id },
    });
    expect(res.status).toBe(200);
    const stored = await prisma.quote.findUniqueOrThrow({ where: { id: quote.id } });
    expect(stored.status).toBe("SENT");
  });
});

describe("statistics compatibility (QQ-006)", () => {
  beforeAll(async () => {
    const user = await prisma.user.create({ data: { email: `stats-${randomUUID()}@test`, passwordHash: "x" } });
    userId = user.id;
    CURRENT_USER.id = userId;
  });

  it("dashboard statusCounts and the issued summary change only on a real send", async () => {
    const draft = await makeDraft();
    await shareRoute(shareRequest(draft.id), { params: { quoteId: draft.id } });

    // After publishing, the draft is still a draft for every statistic.
    const afterShare = await prisma.quote.groupBy({ by: ["status"], where: { userId }, _count: { _all: true } });
    expect(afterShare).toEqual([{ status: "DRAFT", _count: { _all: 1 } }]);

    // The issued-total rule (SENT+APPROVED+REJECTED) ignores it.
    const sentish = await prisma.quote.count({ where: { userId, status: { not: "DRAFT" } } });
    expect(sentish).toBe(0);

    await sendRoute(sendRequest(draft.id), { params: { quoteId: draft.id } });
    const afterSend = await prisma.quote.count({ where: { userId, status: { not: "DRAFT" } } });
    expect(afterSend).toBe(1);
  });
});
