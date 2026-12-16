/**
 * Regression test (Stage 18): GET /quotes/[quoteId] returned 500 because
 * quote-status-badge.tsx called useLocale() without the 'use client'
 * directive while the document page rendered it from a Server Component.
 *
 * Two layers of protection, mirroring what Next.js does at runtime:
 * 1. The page body (an async Server Component) must render to markup for an
 *    authenticated user with a persisted quote — the SSR equivalent of a
 *    200 response.
 * 2. No module in the page's server-side import graph may call React hooks
 *    without declaring 'use client' — the exact rule the React server
 *    runtime enforces in RSC, checked statically so the class of bug can
 *    never return on this page.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const USER_ID = "user-stage18";

vi.mock("@/lib/page-auth", () => ({
  getActivePageUser: async () => USER_ID,
}));

vi.mock("@/lib/prisma", () => {
  const NOW = new Date("2026-12-15T12:00:00Z");
  return {
    prisma: {
      quote: {
        findFirst: async () => ({
          id: "quote-1",
          userId: USER_ID,
          deletedAt: null,
          type: "QUOTE",
          number: "QQ-2026-042",
          title: "Kitchen remodel",
          status: "SENT",
          clientSnapshot: { name: "Acme LLC" },
          companySnapshot: { companyName: "Test Co" },
          issueDate: NOW,
          validUntil: new Date(NOW.getTime() + 7 * 24 * 60 * 60 * 1000),
          decidedAt: null,
          decisionByName: null,
          publicEnabled: false,
          viewCount: 0,
          currency: "USD",
          taxMode: "NONE",
          taxRate: 0,
          discountType: "NONE",
          discountValue: 0,
          notes: null,
          paymentTerms: null,
          total: 1200,
          items: [
            {
              id: "item-1",
              position: 0,
              name: "Cabinet install",
              unit: "pcs",
              quantity: 2,
              unitPrice: 600,
              discountPercent: 0,
              taxRate: null,
              isSection: false,
            },
          ],
          events: [
            { id: "event-1", type: "CREATED", createdAt: NOW, meta: null },
          ],
        }),
      },
      user: {
        findUnique: async () => ({ plan: "FREE", proUntil: null, locale: "en" }),
      },
      companyProfile: {
        findUnique: async () => null,
      },
    },
  };
});

vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => createElement("div", null, children),
}));

vi.mock("./document-card-actions", () => ({
  DocumentCardActions: () => null,
}));

async function renderPage(): Promise<string> {
  const { default: QuoteCardPage } = await import("./page");
  const element = await QuoteCardPage({ params: { quoteId: "quote-1" } });
  return renderToStaticMarkup(element);
}

describe("GET /quotes/[quoteId] regression (Stage 18)", () => {
  it("renders the document page for an authenticated user (the 200 path)", async () => {
    const markup = await renderPage();
    // The page rendered end-to-end: number, client, status badge label (en).
    expect(markup).toContain("QQ-2026-042");
    expect(markup).toContain("Acme LLC");
    expect(markup).toContain("Sent");
  });

  it("keeps hooks out of the page's server import graph (RSC rule)", async () => {
    const offenders = serverGraphHookOffenders(path.join(import.meta.dirname, "page.tsx"));
    expect(offenders).toEqual([]);
  });
});

/** Minimal comment-stripped source scan: does this module call React hooks? */
function usesHooks(source: string): boolean {
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
  return /\buse[A-Z][A-Za-z0-9]*\s*\(/.test(withoutComments);
}

/**
 * Walks the import graph of a Server Component the way the React server
 * runtime does: files declaring 'use client' start a client boundary (their
 * hooks are fine); everything below the boundary must be hook-free.
 * Returns the server-side files that violate the rule.
 */
function serverGraphHookOffenders(entry: string, seen = new Set<string>()): string[] {
  const offenders: string[] = [];
  const visit = (file: string) => {
    const resolved = resolveLocal(file);
    if (!resolved || seen.has(resolved)) return;
    seen.add(resolved);
    const source = readFileSync(resolved, "utf8");
    const isClient = source.trimStart().startsWith('"use client"') || source.trimStart().startsWith("'use client'");
    if (!isClient && usesHooks(source)) {
      offenders.push(path.relative(import.meta.dirname, resolved));
    }
    if (isClient) return; // client boundary: hooks allowed, imports stop here
    for (const imported of localImports(source)) visit(imported);
  };
  visit(entry);
  return offenders;
}

/** Import specifiers from non-type import/export-from statements. */
function localImports(source: string): string[] {
  const specifiers: string[] = [];
  const re = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+\{[^}]*\}\s*from\s*|[\s\S]*?from\s*)?["']([^"']+)["']/g;
  for (const match of source.matchAll(re)) specifiers.push(match[1]);
  return specifiers.filter(
    (spec) => spec.startsWith("./") || spec.startsWith("../") || spec.startsWith("@/")
  );
}

function resolveLocal(specOrPath: string): string | null {
  const base = specOrPath.startsWith("@/")
    ? path.join(import.meta.dirname, "../../..", specOrPath.slice(2))
    : path.resolve(import.meta.dirname, specOrPath);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ];
  for (const candidate of candidates) {
    try {
      if (readFileSync(candidate).length >= 0) return candidate;
    } catch {
      // not this candidate
    }
  }
  return null;
}
