import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, requireUserId } from "@/lib/api";
import { generateToken } from "@/lib/tokens";
import { requestOrigin } from "@/lib/request-origin";

type RouteContext = { params: { quoteId: string } };

/**
 * Enables the public link: generates the crypto token, flips publicEnabled on
 * and moves DRAFT → SENT (sentAt + SENT event). Sharing is idempotent — the
 * token is kept once issued so already-shared links stay valid; APPROVED and
 * REJECTED documents are not reset to SENT (only the owner's reopen does that).
 */
export async function POST(req: Request, { params }: RouteContext) {
  try {
    const { userId } = await requireUserId();
    const quote = await prisma.quote.findFirst({
      where: { id: params.quoteId, userId, deletedAt: null },
    });
    if (!quote) {
      throw new ApiError(404, "NOT_FOUND", "Document not found.");
    }

    const now = new Date();
    const publicToken = quote.publicToken ?? generateToken();
    const wasDraft = quote.status === "DRAFT";

    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.quote.update({
        where: { id: quote.id },
        data: {
          publicToken,
          publicEnabled: true,
          ...(wasDraft ? { status: "SENT", sentAt: now } : {}),
        },
      });
      await tx.quoteEvent.create({
        data: {
          quoteId: quote.id,
          type: "SENT",
          // The token itself is never logged — it is a capability.
          meta: { shared: true, firstShare: !quote.publicEnabled, ...(wasDraft ? { fromDraft: true } : {}) },
        },
      });
      return saved;
    });

    return Response.json({
      publicToken,
      shareUrl: `${requestOrigin(req)}/q/${publicToken}`,
      status: updated.status,
      sentAt: updated.sentAt?.toISOString() ?? null,
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
