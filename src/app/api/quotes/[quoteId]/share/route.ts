import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, requireUserId } from "@/lib/api";
import { generateToken } from "@/lib/tokens";
import { requestOrigin } from "@/lib/request-origin";

type RouteContext = { params: { quoteId: string } };

/**
 * Enables the public link: generates the crypto token and flips publicEnabled.
 * QQ-006: sharing is NOT sending — the status and sentAt stay untouched, so a
 * DRAFT remains an editable DRAFT and dashboard statistics stay honest until a
 * real send happens (POST .../send). Sharing is idempotent — the token is kept
 * once issued so already-shared links stay valid; a decided document keeps its
 * status (only the owner's reopen does that).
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

    const wasDisabled = !quote.publicEnabled;
    const publicToken = quote.publicToken ?? generateToken();

    const updated = await prisma.quote.update({
      where: { id: quote.id },
      data: {
        publicToken,
        publicEnabled: true,
      },
    });

    // QQ-006 item 7: no SENT event here — a repeated open of the Share window
    // must not fabricate send history. SHARED is only logged on the first
    // enable, so the timeline shows one clean entry per link.
    if (wasDisabled) {
      await prisma.quoteEvent.create({
        data: {
          quoteId: quote.id,
          type: "SHARED",
          // The token itself is never logged — it is a capability.
          meta: { firstShare: true },
        },
      });
    }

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
