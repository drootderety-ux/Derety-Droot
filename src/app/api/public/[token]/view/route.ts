import { prisma } from "@/lib/prisma";
import { apiErrorResponse } from "@/lib/api";
import { consumeRateLimit } from "@/lib/rate-limit";
import { trustedForwardedIp } from "@/lib/client-ip";
import { isBotUserAgent } from "@/lib/bot-filter";

type RouteContext = { params: { token: string } };

/**
 * Session-scoped view counter (ТЗ §4.4): the public page pings this once per
 * browser session. The cookie is the guard — a session that already viewed
 * the document is a no-op, so viewCount cannot be inflated by refreshes.
 * Owner review item 9: bot/link-preview user agents are not counted at all,
 * and the ping itself is rate limited per IP+token.
 */
export async function POST(req: Request, { params }: RouteContext) {
  try {
    const quote = await prisma.quote.findFirst({
      where: { publicToken: params.token, publicEnabled: true, deletedAt: null },
      select: { id: true, status: true, firstViewedAt: true },
    });
    if (!quote) {
      return Response.json({ error: { code: "NOT_FOUND", message: "Document not found." } }, { status: 404 });
    }
    // QQ-006: a published DRAFT (the Ready state) is viewable — the owner
    // shared the link on purpose — but it is not "viewed by the client" in
    // the statistics sense until it is really SENT.

    // Bots and link previews render the page for a snapshot, not a human —
    // they must not count (no increment, no VIEW event). The response is
    // still 204 so the preview machinery is not disturbed.
    if (isBotUserAgent(req.headers.get("user-agent"))) {
      return new Response(null, { status: 204 });
    }

    // A published DRAFT (Ready) is viewable but not yet part of the sent
    // lifecycle: no viewCount, no VIEWED event — the owner has not sent it.
    if (quote.status === "DRAFT") {
      return new Response(null, { status: 204 });
    }

    // Rate limit: 30 view pings per IP+token per minute (owner review item 4).
    const limit = await consumeRateLimit(
      "publicQuotePage",
      `${trustedForwardedIp(req.headers.get("x-forwarded-for")) ?? "unknown"}:${params.token}`
    );
    if (!limit.allowed) {
      return Response.json(
        { error: { code: "RATE_LIMITED", message: "Too many requests." } },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
      );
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
        // Secure is always on: modern browsers exempt localhost from the
        // secure-cookie rule, so local dev over http://localhost still
        // receives it (see README "Cookie behavior").
        "Set-Cookie": `${cookieName}=1; Path=/; HttpOnly; Secure; SameSite=Lax`,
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
