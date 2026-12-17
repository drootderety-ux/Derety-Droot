/**
 * QQ-009 regression: the Pricing page must not advertise user templates —
 * the feature does not exist (deferred to QQ-010, stage 3). The row was
 * rendered from plan.maxTemplates before; this test renders the real page
 * and asserts the row is gone while the honest rows remain.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/auth", () => ({ auth: async () => null }));

async function renderPage(): Promise<string> {
  const { default: PricingPage } = await import("./page");
  // The page is an async Server Component — await it before SSR.
  const element = await PricingPage();
  return renderToStaticMarkup(element);
}

describe("Pricing page (QQ-009)", () => {
  it("does not advertise templates", async () => {
    const markup = await renderPage();
    expect(markup).not.toContain("Templates");
    expect(markup).not.toContain("Шаблоны");
  });

  it("still advertises the implemented limits", async () => {
    const markup = await renderPage();
    expect(markup).toContain("Quotes per month");
    expect(markup).toContain("Price list items");
    expect(markup).toContain("Clients");
    expect(markup).toContain("Watermark");
  });
});
