import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, readJsonBody } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { publicDecisionSchema } from "@/lib/validation";
import { applyDecision } from "@/lib/quote-decision";

type RouteContext = { params: { token: string } };

/**
 * Public approve/reject endpoint (no session — the token IS the capability).
 * Idempotency: once decidedAt is set, repeat requests never re-decide; they
 * return the current state. The decision logic itself lives in
 * lib/quote-decision.ts and is unit-tested there.
 */
export async function POST(req: Request, { params }: RouteContext) {
  try {
    const input = parseBodyOr400(await readJsonBody(req), publicDecisionSchema);

    const quote = await prisma.quote.findFirst({
      where: { publicToken: params.token, publicEnabled: true, deletedAt: null },
      select: { id: true, status: true, decidedAt: true, decisionByName: true, decisionComment: true },
    });
    if (!quote || quote.status === "DRAFT") {
      // A DRAFT never got a share link with enabled access; hide its existence either way.
      throw new ApiError(404, "NOT_FOUND", "Document not found.");
    }

    const outcome = applyDecision(quote, {
      decision: input.decision,
      decisionByName: input.decisionByName,
      decisionComment: input.decisionComment,
      decisionIp: clientIp(req),
      decisionUserAgent: req.headers.get("user-agent"),
    }, new Date());

    if (outcome.kind === "error") {
      throw new ApiError(409, outcome.code, outcome.message);
    }

    if (outcome.kind === "unchanged") {
      return Response.json({
        status: outcome.status,
        decidedAt: outcome.decidedAt.toISOString(),
        decisionByName: outcome.decisionByName,
        decisionComment: outcome.decisionComment,
        idempotent: true,
      });
    }

    await prisma.$transaction(async (tx) => {
      await tx.quote.update({ where: { id: quote.id }, data: outcome.update });
      await tx.quoteEvent.create({
        data: {
          quoteId: quote.id,
          type: outcome.eventType,
          meta: { by: outcome.update.decisionByName, comment: outcome.update.decisionComment },
        },
      });
    });

    return Response.json({
      status: outcome.update.status,
      decidedAt: outcome.update.decidedAt.toISOString(),
      decisionByName: outcome.update.decisionByName,
      decisionComment: outcome.update.decisionComment,
      idempotent: false,
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

function clientIp(req: Request): string | null {
  const forwarded = req.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || null;
}
