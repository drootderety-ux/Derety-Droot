import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, requireUserId } from "@/lib/api";

type RouteContext = { params: { quoteId: string } };

/**
 * The explicit send action (QQ-006): the only place a DRAFT becomes SENT.
 * Sharing a link (POST .../share) no longer does this — the owner must press
 * "Send" so the "sent" statistics and the edit lock reflect reality.
 *
 * Atomic gate (the owner-review-8 pattern): the DRAFT → SENT flip is ONE
 * conditional updateMany — `where: { status: "DRAFT" }` — so two parallel
 * sends cannot both write a SENT event. Re-sending an already-SENT document
 * is a no-op (200, no duplicate event); a decided document answers 409.
 */
export async function POST(_req: Request, { params }: RouteContext) {
  try {
    const { userId } = await requireUserId();
    const quote = await prisma.quote.findFirst({
      where: { id: params.quoteId, userId, deletedAt: null },
      select: { id: true, status: true },
    });
    if (!quote) {
      throw new ApiError(404, "NOT_FOUND", "Document not found.");
    }

    if (quote.status === "APPROVED" || quote.status === "REJECTED") {
      throw new ApiError(409, "QUOTE_NOT_SENT", "Only a draft or a sent document can be sent.");
    }

    if (quote.status === "SENT") {
      // Idempotent: a double click (or a second tab) must not duplicate
      // sentAt or the SENT event.
      return Response.json({ status: quote.status, alreadySent: true });
    }

    const now = new Date();
    // Conditional flip: count > 0 means this request won the transition.
    const flipped = await prisma.quote.updateMany({
      where: { id: quote.id, status: "DRAFT" },
      data: { status: "SENT", sentAt: now },
    });
    if (flipped.count > 0) {
      await prisma.quoteEvent.create({
        data: { quoteId: quote.id, type: "SENT", meta: { manual: true } },
      });
      return Response.json({ status: "SENT", alreadySent: false });
    }

    // Lost a race with a parallel send — answer from the current state.
    const fresh = await prisma.quote.findUnique({ where: { id: quote.id }, select: { status: true } });
    return Response.json({ status: fresh?.status ?? quote.status, alreadySent: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
