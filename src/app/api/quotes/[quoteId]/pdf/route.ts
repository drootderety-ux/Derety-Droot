import { chromium } from "playwright";
import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, requireUserId } from "@/lib/api";
import { getEntitlements } from "@/config/pricing";
import { pdfPageOptions } from "@/lib/pdf-page";
import { printPageRenderUrl } from "@/lib/request-origin";
import { consumeRateLimit } from "@/lib/rate-limit";
import { acquireRenderSlot, PDF_MAX_CONCURRENT_RENDERS } from "@/lib/pdf-semaphore";

type RouteContext = { params: { quoteId: string } };

const PDF_RENDER_TIMEOUT_MS = 30_000;

/**
 * PDF export (ТЗ FR-20): renders the owner-only /print/[quoteId] view in
 * headless Chromium and streams the result back. Page size and margins come
 * from the profile (LETTER 8.5x11in / 0.6in, A4 / 15mm); the session cookie
 * is forwarded so Chromium fetches the page as the requesting owner. A
 * Free-plan document carries the watermark inside the rendered page itself.
 * Owner review item 4: 10 renders per user per hour (DB limiter) and a
 * global semaphore of 2 concurrent Chromium renders with a 30 s queue —
 * unbounded renders are the cheapest way to kill the server.
 */
export async function POST(req: Request, { params }: RouteContext) {
  try {
    const { userId } = await requireUserId();

    // Per-user render budget: 10/hour (each render costs a full Chromium).
    const limit = await consumeRateLimit("pdfRender", userId);
    if (!limit.allowed) {
      return Response.json(
        { error: { code: "RATE_LIMITED", message: "Too many PDF exports. Please try again later." } },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
      );
    }

    const quote = await prisma.quote.findFirst({
      where: { id: params.quoteId, userId, deletedAt: null },
      select: { id: true, number: true, userId: true },
    });
    if (!quote) {
      throw new ApiError(404, "NOT_FOUND", "Document not found.");
    }

    const [user, profile] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { plan: true, proUntil: true } }),
      prisma.companyProfile.findUnique({ where: { userId }, select: { pageSize: true } }),
    ]);
    const watermark = getEntitlements(user ?? { plan: "FREE", proUntil: null }).watermark;

    // Stage 16: the render browser lives in the same container as the app,
    // so it opens the page over the INTERNAL address — the container may not
    // be able to reach its own public APP_URL (DNS, TLS, firewall). Public
    // APP_URL keeps its uses: share links and email links.
    const printUrl = printPageRenderUrl(quote.id);
    let pdf: Buffer;
    try {
      const slot = await acquireRenderSlot();
      if (!slot.ok) {
        // Queue is full for PDF_QUEUE_TIMEOUT_MS — shed load instead of
        // piling up browsers. Retry-After points past the queue window.
        throw new ApiError(
          503,
          "PDF_BUSY",
          `The PDF renderer is busy (max ${PDF_MAX_CONCURRENT_RENDERS} concurrent renders). Please try again shortly.`
        );
      }
      try {
        // System Chromium (Docker: PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH points
        // at /usr/bin/chromium-browser). Without it Playwright looks for its
        // own downloaded browser, which the production image does not ship.
        // The Chromium sandbox is off inside the container: user namespaces
        // are unavailable there and the app already runs as an unprivileged
        // user in its own container (PDF_CHROMIUM_SANDBOX=0, set in the
        // Dockerfile). Locally the sandbox stays on.
        const browser = await chromium.launch({
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
          chromiumSandbox: process.env.PDF_CHROMIUM_SANDBOX === "0" ? false : undefined,
        });
        try {
          const context = await browser.newContext({
            extraHTTPHeaders: {
              // Forward the owner session so the print view authorizes.
              ...(req.headers.get("cookie") ? { cookie: req.headers.get("cookie") as string } : {}),
            },
          });
          const page = await context.newPage();
          await page.goto(printUrl, { waitUntil: "networkidle", timeout: PDF_RENDER_TIMEOUT_MS });
          pdf = await page.pdf({
            ...pdfPageOptions(profile?.pageSize),
            printBackground: true,
          });
          await context.close();
        } finally {
          await browser.close();
        }
      } finally {
        slot.release();
      }
    } catch (renderError) {
      if (renderError instanceof ApiError) throw renderError;
      console.error("PDF render failed", renderError);
      throw new ApiError(500, "PDF_RENDER_FAILED", "Could not render the PDF. Please try again.");
    }

    await prisma.quoteEvent.create({
      data: { quoteId: quote.id, type: "PDF_DOWNLOADED", meta: { number: quote.number } },
    });

    const filename = pdfFilename(quote.number);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/** Keeps only characters that are safe in a Content-Disposition filename. */
function pdfFilename(number: string): string {
  const safe = number.replace(/[^A-Za-z0-9._-]/g, "_");
  return `${safe || "document"}.pdf`;
}
