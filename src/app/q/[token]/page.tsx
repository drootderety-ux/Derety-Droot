import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { getEntitlements } from "@/config/pricing";
import { buildDocumentProps } from "@/lib/quote-document-data";
import { PublicQuoteView } from "./public-quote-view";

/**
 * Public document page (ТЗ §4.4): reachable WITHOUT authorization — the
 * unguessable public token is the capability. Served while the owner has
 * sharing enabled and the document is not deleted. A published DRAFT (the
 * Ready state, QQ-006) renders view-only: the decision form below keys off
 * the SENT status, and the decision server rejects everything else.
 */
export async function generateMetadata({ params }: { params: { token: string } }): Promise<Metadata> {
  const quote = await prisma.quote.findFirst({
    where: { publicToken: params.token, publicEnabled: true, deletedAt: null },
    select: { number: true, title: true },
  });
  return { title: quote ? `${quote.title ?? quote.number} — QuickQuote` : "QuickQuote" };
}

export default async function PublicQuotePage({ params }: { params: { token: string } }) {
  const quote = await prisma.quote.findFirst({
    where: { publicToken: params.token, publicEnabled: true, deletedAt: null },
    include: { items: { orderBy: { position: "asc" } } },
  });
  if (!quote) notFound();

  const [user, profile] = await Promise.all([
    prisma.user.findUnique({ where: { id: quote.userId }, select: { plan: true, proUntil: true } }),
    prisma.companyProfile.findUnique({
      where: { userId: quote.userId },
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
    <PublicQuoteView
      token={params.token}
      document={buildDocumentProps(
        quote,
        profile ?? { brandColor: "#4F46E5", pageSize: "LETTER", documentLocale: "en", defaultTaxLabel: "Sales tax" },
        watermark
      )}
      initialStatus={quote.status}
      initialDecidedAt={quote.decidedAt?.toISOString() ?? null}
      initialDecisionByName={quote.decisionByName}
      initialDecisionComment={quote.decisionComment}
      initialExpired={!!quote.validUntil && quote.validUntil.getTime() < Date.now()}
    />
  );
}
