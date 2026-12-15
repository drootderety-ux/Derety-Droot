import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, readJsonBody } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { publicDecisionSchema } from "@/lib/validation";
import { applyDecisionAtomic, decisionResponse } from "@/lib/quote-decision-server";
import { consumeRateLimit } from "@/lib/rate-limit";
import { trustedForwardedIp } from "@/lib/client-ip";
import { sendEmail } from "@/lib/email/email";
import { renderEmail } from "@/lib/email/templates";
import { requestOrigin } from "@/lib/request-origin";

type RouteContext = { params: { token: string } };

/**
 * Public approve/reject endpoint (no session — the token IS the capability).
 * Owner review item 3: the decision is an atomic conditional update (two
 * parallel requests yield exactly one event), expiry is enforced server-side
 * (410 DOCUMENT_EXPIRED), and the IP comes from the trusted-proxy rule.
 * Decision logic lives in lib/quote-decision.ts (pure) and
 * lib/quote-decision-server.ts (atomic write) and is unit-tested there.
 */
export async function POST(req: Request, { params }: RouteContext) {
  try {
    const input = parseBodyOr400(await readJsonBody(req), publicDecisionSchema);

    const quote = await prisma.quote.findFirst({
      where: { publicToken: params.token, publicEnabled: true, deletedAt: null },
      select: { id: true, status: true },
    });
    if (!quote || quote.status === "DRAFT") {
      // A DRAFT never got a share link with enabled access; hide its existence either way.
      throw new ApiError(404, "NOT_FOUND", "Document not found.");
    }

    // Rate limit: 30 decisions per IP+token per minute (shares the public
    // page budget shape; abusive floods here cost a write each).
    const limit = await consumeRateLimit(
      "publicQuotePage",
      `${trustedForwardedIp(req.headers.get("x-forwarded-for")) ?? "unknown"}:${params.token}`
    );
    if (!limit.allowed) {
      return Response.json(
        { error: { code: "RATE_LIMITED", message: "Too many requests. Please try again later." } },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
      );
    }

    const result = await applyDecisionAtomic(quote.id, params.token, {
      decision: input.decision,
      decisionByName: input.decisionByName,
      decisionComment: input.decisionComment,
      decisionIp: trustedForwardedIp(req.headers.get("x-forwarded-for")),
      decisionUserAgent: req.headers.get("user-agent"),
    }, new Date());

    if (result.outcome.kind === "error") {
      // DOCUMENT_EXPIRED maps to 410 Gone; the rest are 409 conflicts.
      const status = result.outcome.code === "DOCUMENT_EXPIRED" ? 410 : 409;
      throw new ApiError(status, result.outcome.code, result.outcome.message);
    }

    // Owner email notification (owner review item 1): a REAL decision write
    // notifies the owner — subject, client name, document number, link.
    // Fire-and-forget: the client decision must not fail because SMTP did.
    if (result.appliedByThisRequest) {
      void notifyOwnerOfDecision(quote.id, requestOrigin(req)).catch((error) => console.error("decision notification failed", error));
    }

    return decisionResponse(result.outcome);
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/** Compose and send the owner notification after a client decision. */
async function notifyOwnerOfDecision(quoteId: string, origin: string): Promise<void> {
  const quote = await prisma.quote.findUnique({
    where: { id: quoteId },
    select: {
      id: true,
      number: true,
      title: true,
      type: true,
      status: true,
      clientSnapshot: true,
      userId: true,
    },
  });
  if (!quote) return;
  const owner = await prisma.user.findUnique({
    where: { id: quote.userId },
    select: { email: true, locale: true, plan: true, proUntil: true },
  });
  if (!owner) return;

  // Free-plan users have view notifications off (PRICING entitlements).
  const { getEntitlements } = await import("@/config/pricing");
  if (!getEntitlements(owner).viewNotifications) return;

  const clientName =
    typeof quote.clientSnapshot === "object" && quote.clientSnapshot !== null && "name" in quote.clientSnapshot
      ? String((quote.clientSnapshot as { name?: unknown }).name ?? "")
      : "";
  const documentLabel = `${quote.number}${quote.title ? ` — ${quote.title}` : ""}`;
  if (!origin) return; // Without an origin the link cannot be built.

  await sendEmail({
    to: owner.email,
    ...renderEmail({
      kind: "decisionNotification",
      locale: owner.locale === "ru" ? "ru" : "en",
      approved: quote.status === "APPROVED",
      clientName: clientName || "—",
      documentLabel,
      documentUrl: `${origin.replace(/\/$/, "")}/quotes/${quote.id}`,
    }),
  });
}
