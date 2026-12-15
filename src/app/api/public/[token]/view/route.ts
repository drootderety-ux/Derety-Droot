import { prisma } from "@/lib/prisma";
import { apiErrorResponse } from "@/lib/api";

type RouteContext = { params: { token: string } };

/**
 * Session-scoped view counter (ТЗ §4.4): the public page pings this once per
 * browser session. The cookie is the guard — a session that already viewed
 * the document is a no-op, so viewCount cannot be inflated by refreshes.
 */
export async function POST(req: Request, { params }: RouteContext) {
  try {
    const quote = await prisma.quote.findFirst({
      where: { publicToken: params.token, publicEnabled: true, deletedAt: null },
      select: { id: true, status: true, firstViewedAt: true },
    });
    if (!quote || quote.status === "DRAFT") {
      return Response.json({ error: { code: "NOT_FOUND", message: "Document not found." } }, { status: 404 });
    }

    const cookieName = viewCookieName(quote.id);
    const alreadyCounted = req.headers
      .get("cookie")
      ?.split(";")
      .some((raw) => raw.trim().startsWith(`${cookieName}=`));

    if (alreadyCounted) {
      return new Response(null, { status: 204 });
    }

    const now = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.quote.update({
        where: { id: quote.id },
        data: {
          viewCount: { increment: 1 },
          firstViewedAt: quote.firstViewedAt ?? now,
          lastViewedAt: now,
        },
      });
      await tx.quoteEvent.create({ data: { quoteId: quote.id, type: "VIEWED" } });
    });

    return new Response(null, {
      status: 204,
      headers: {
        "Set-Cookie": `${cookieName}=1; Path=/; HttpOnly; SameSite=Lax`,
      },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/** Quote id, not token: the cookie must survive token rotation and leak nothing. */
function viewCookieName(quoteId: string): string {
  return `qq_viewed_${quoteId.replace(/[^A-Za-z0-9]/g, "")}`;
}
