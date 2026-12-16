import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getActivePageUser } from "@/lib/page-auth";
import { getEntitlements } from "@/config/pricing";
import { buildDocumentProps } from "@/lib/quote-document-data";
import { QuoteDocument } from "@/components/quotes/quote-document";

/**
 * PDF source view (ТЗ FR-20): owner-only, no app chrome, no preview scaling —
 * the PDF route renders exactly this page in headless Chromium. Kept free of
 * interactive elements so the printed layout is never clipped.
 */
export default async function PrintQuotePage({ params }: { params: { quoteId: string } }) {
  // Same session recheck as the API routes (owner review round 4): the print
  // view renders the exact document the PDF route prints, so a revoked
  // session must not read it either. Redirect (not notFound) so a stale
  // cookie ends on a screen the user can recover from.
  const userId = await getActivePageUser();
  if (!userId) redirect("/login");

  const quote = await prisma.quote.findFirst({
    where: { id: params.quoteId, userId, deletedAt: null },
    include: { items: { orderBy: { position: "asc" } } },
  });
  if (!quote) notFound();

  const [user, profile] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { plan: true, proUntil: true } }),
    prisma.companyProfile.findUnique({
      where: { userId },
      select: {
        brandColor: true,
        pageSize: true,
        documentLocale: true,
        defaultTaxLabel: true,
        logoUrl: true,
      },
    }),
  ]);
  const watermark = getEntitlements(user ?? { plan: "FREE", proUntil: null }).watermark;

  return (
    <div className="bg-white">
      <QuoteDocument
        {...buildDocumentProps(
          quote,
          profile ?? { brandColor: "#4F46E5", pageSize: "LETTER", documentLocale: "en", defaultTaxLabel: "Sales tax" },
          watermark
        )}
      />
    </div>
  );
}
