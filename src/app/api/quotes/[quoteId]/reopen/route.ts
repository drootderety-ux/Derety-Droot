import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, requireUserId } from "@/lib/api";

type RouteContext = { params: { quoteId: string } };

/**
 * Owner-side reopen (ТЗ §4.4): a decided document (APPROVED/REJECTED) returns
 * to SENT so the client can decide again. The decision fields are cleared and
 * the canceled decision is preserved in the REOPENED event's meta.
 */
export async function POST(_req: Request, { params }: RouteContext) {
  try {
    const { userId } = await requireUserId();
    const quote = await prisma.quote.findFirst({
      where: { id: params.quoteId, userId, deletedAt: null },
    });
    if (!quote) {
      throw new ApiError(404, "NOT_FOUND", "Document not found.");
    }
    if (quote.status !== "APPROVED" && quote.status !== "REJECTED") {
      throw new ApiError(409, "QUOTE_NOT_DECIDED", "Only a decided document can be reopened.");
    }

    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.quote.update({
        where: { id: quote.id },
        data: {
          status: "SENT",
          decidedAt: null,
          decisionByName: null,
          decisionComment: null,
          decisionIp: null,
          decisionUserAgent: null,
        },
      });
      await tx.quoteEvent.create({
        data: {
          quoteId: quote.id,
          type: "REOPENED",
          meta: {
            previousStatus: quote.status,
            canceledDecision: {
              by: quote.decisionByName,
              at: quote.decidedAt?.toISOString() ?? null,
              comment: quote.decisionComment,
            },
          },
        },
      });
      return saved;
    });

    return Response.json({ status: updated.status });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
