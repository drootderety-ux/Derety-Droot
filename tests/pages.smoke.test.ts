/**
 * CI page smoke checks (Stage 19): every key page must answer 200 and render
 * its key content against a PRODUCTION build (`next start`) backed by a real
 * PostgreSQL 16 — never against mocks or stubs.
 *
 * Why: the Stage 18 bug (GET /quotes/[quoteId] returned 500 because
 * quote-status-badge.tsx called useLocale() without 'use client') passed the
 * whole CI because no check ever requested the rendered pages. This suite is
 * that check. On the unfixed tree (0f8adbe) the /quotes/[quoteId] case fails
 * with a 500 — the proof is recorded in PR #18.
 *
 * Architecture: the repo already ships Playwright (the PDF route renders
 * through it) and Vitest (all unit + Stage 18 SSR tests), so this suite is a
 * Vitest file that drives Playwright Chromium — no new test framework.
 *
 * Session pages (dashboard, /quotes/[quoteId], /print/[quoteId]) are reached
 * with a REAL login: the suite fills the login form of the built app with the
 * seeded demo user, exactly as a user would.
 *
 * Runs in the standard CI job of every PR (see .github/workflows/ci.yml):
 * the workflow builds the app, migrates + seeds PostgreSQL 16, starts
 * `next start`, and points SMOKE_BASE_URL at it. Without SMOKE_BASE_URL
 * (a bare local `pnpm test` with no server) the suite skips itself so the
 * unit tier stays runnable offline.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, expect as playwrightExpect, type Browser, type Page } from "playwright/test";
import { PrismaClient } from "@prisma/client";

const BASE_URL = process.env.SMOKE_BASE_URL ?? "";
const DEMO_EMAIL = "demo@quickquote.test";
const DEMO_PASSWORD = "Demo12345!";

const suite = BASE_URL ? describe : describe.skip;

/** Page loads and Playwright auto-waiting need more than Vitest's 5 s default. */
const SMOKE_TIMEOUT_MS = 60_000;

let browser: Browser;
let prisma: PrismaClient;

/** Seeded demo data the suite asserts against (prisma/seed.ts). */
interface SeededQuote {
  id: string;
  number: string;
  status: string;
  title: string | null;
  publicToken: string | null;
}

let sentQuote: SeededQuote;

beforeAll(async () => {
  browser = await chromium.launch();
  prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });

  // The quote the owner sees in the cabinet: a SENT document with the public
  // link enabled — exercises the status badge (the Stage 18 bug) and gives
  // the public token for /q/[token].
  const quote = await prisma.quote.findFirst({
    where: { number: "QT-0002", deletedAt: null },
    select: { id: true, number: true, status: true, title: true, publicToken: true },
  });
  if (!quote || !quote.publicToken) {
    throw new Error(
      "Seed data missing: run `pnpm db:deploy && pnpm db:seed` against DATABASE_URL before the smoke suite."
    );
  }
  sentQuote = quote as SeededQuote;
});

afterAll(async () => {
  await browser?.close();
  await prisma?.$disconnect();
});

/** Fills the login form of the built app and waits for the dashboard. */
async function loginAsDemo(page: Page): Promise<void> {
  await page.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill(DEMO_EMAIL);
  await page.getByLabel("Password").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL("**/dashboard", { timeout: 30_000 });
}

suite("CI page smoke checks (production build, PostgreSQL 16)", () => {
  it("GET /login — 200 with the login form", async () => {
    const page = await browser.newPage();
    try {
      const response = await page.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
      expect(response?.status()).toBe(200);
      // CardTitle renders a <div>, not a heading element — assert on the text.
      await playwrightExpect(page.getByText("Log in", { exact: true }).first()).toBeVisible();
      await playwrightExpect(page.getByLabel("Email")).toBeVisible();
      await playwrightExpect(page.getByLabel("Password")).toBeVisible();
      await playwrightExpect(page.getByRole("button", { name: "Log in" })).toBeVisible();
    } finally {
      await page.close();
    }
  }, SMOKE_TIMEOUT_MS);

  it("GET /signup — 200 with the registration form", async () => {
    const page = await browser.newPage();
    try {
      const response = await page.goto(`${BASE_URL}/signup`, { waitUntil: "domcontentloaded" });
      expect(response?.status()).toBe(200);
      await playwrightExpect(page.getByText("Create your account")).toBeVisible();
      await playwrightExpect(page.getByRole("button", { name: "Sign up" })).toBeVisible();
    } finally {
      await page.close();
    }
  }, SMOKE_TIMEOUT_MS);

  it("real login with the seeded demo user lands on the dashboard", async () => {
    const page = await browser.newPage();
    try {
      await loginAsDemo(page);
      await playwrightExpect(page).toHaveURL(/\/dashboard$/);
    } finally {
      await page.close();
    }
  }, SMOKE_TIMEOUT_MS);

  it("GET /dashboard — 200 with the document list after login", async () => {
    const page = await browser.newPage();
    try {
      await loginAsDemo(page);
      await playwrightExpect(page.getByText("Dashboard", { exact: true }).first()).toBeVisible();
      await playwrightExpect(page.getByRole("link", { name: "New document" })).toBeVisible();
      // The seeded demo data is in the list — the page is really DB-backed.
      await playwrightExpect(page.getByRole("table").getByText("QT-0002")).toBeVisible();
      await playwrightExpect(page.getByText("Sent", { exact: true }).first()).toBeVisible();
    } finally {
      await page.close();
    }
  }, SMOKE_TIMEOUT_MS);

  it("GET /quotes/[quoteId] — 200 with number, title and status badge (Stage 18 regression)", async () => {
    const page = await browser.newPage();
    try {
      // Owner-only page: a real login first, exactly as a user reaches it.
      await loginAsDemo(page);
      const response = await page.goto(`${BASE_URL}/quotes/${sentQuote.id}`, { waitUntil: "domcontentloaded" });
      // The Stage 18 bug answered 500 here — any non-200 fails the suite.
      expect(response?.status()).toBe(200);
      await playwrightExpect(page.getByText(sentQuote.number, { exact: true })).toBeVisible();
      // The title appears twice (page header + document sheet) — first() is fine.
      await playwrightExpect(page.getByText(sentQuote.title ?? "").first()).toBeVisible();
      await playwrightExpect(page.getByText("Sent", { exact: true })).toBeVisible();
    } finally {
      await page.close();
    }
  }, SMOKE_TIMEOUT_MS);

  it("GET /print/[quoteId] — 200 with the print layout of the document", async () => {
    const page = await browser.newPage();
    try {
      // Owner-only PDF source view: reached with the same real session.
      await loginAsDemo(page);
      const response = await page.goto(`${BASE_URL}/print/${sentQuote.id}`, { waitUntil: "domcontentloaded" });
      expect(response?.status()).toBe(200);
      // The print view is the bare QuoteDocument (PDF source): company header,
      // the document sheet, and — on the demo user's Free plan — the watermark.
      await playwrightExpect(page.getByText("Demo Roofing LLC")).toBeVisible();
      await playwrightExpect(page.locator('[aria-label="Quote — QuickQuote"]')).toBeVisible();
      await playwrightExpect(page.getByText("QuickQuote preview")).toBeVisible();
      await playwrightExpect(page.getByText("Gutter installation")).toBeVisible();
    } finally {
      await page.close();
    }
  }, SMOKE_TIMEOUT_MS);

  it("GET /q/[token] — 200 with the document and the approve button (no session)", async () => {
    const page = await browser.newPage();
    try {
      const response = await page.goto(`${BASE_URL}/q/${sentQuote.publicToken}`, { waitUntil: "domcontentloaded" });
      expect(response?.status()).toBe(200);
      await playwrightExpect(page.getByRole("button", { name: "Approve quote" })).toBeVisible();
      await playwrightExpect(page.getByRole("button", { name: "Reject" })).toBeVisible();
      await playwrightExpect(page.getByText("Demo Roofing LLC")).toBeVisible();
    } finally {
      await page.close();
    }
  }, SMOKE_TIMEOUT_MS);
});
