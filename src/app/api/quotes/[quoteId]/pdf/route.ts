import { chromium } from "playwright";
import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, requireUserId } from "@/lib/api";
import { getEntitlements } from "@/config/pricing";
import { pdfPageOptions } from "@/lib/pdf-page";
import { requestOrigin } from "@/lib/request-origin";

type RouteContext = { params: { quoteId: string } };

const PDF_RENDER_TIMEOUT_MS = 30_000;

/**
 * PDF export (ТЗ FR-20): renders the owner-only /print/[quoteId] view in
 * headless Chromium and streams the result back. Page size and margins come
 * from the profile (LETTER 8.5x11in / 0.6in, A4 / 15mm); the session cookie
 * is forwarded so Chromium fetches the page as the requesting owner. A
 * Free-plan document carries the watermark inside the rendered page itself.
 */
export async function POST(req: Request, { params }: RouteContext) {
  try {
    const { userId } = await requireUserId();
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

    const printUrl = `${requestOrigin(req)}/print/${quote.id}`;
    let pdf: Buffer;
    try {
      const browser = await chromium.launch();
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
    } catch (renderError) {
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
