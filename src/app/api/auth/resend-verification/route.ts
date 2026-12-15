import { prisma } from "@/lib/prisma";
import { apiErrorResponse, readJsonBody } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { forgotPasswordSchema } from "@/lib/validation";
import { generateToken, hashToken } from "@/lib/tokens";
import { sendEmail } from "@/lib/email/email";
import { renderEmail } from "@/lib/email/templates";
import { consumeRateLimit } from "@/lib/rate-limit";
import { trustedForwardedIp } from "@/lib/client-ip";
import { requestOrigin } from "@/lib/request-origin";

const EMAIL_VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Re-request a verification link for an existing account (owner review item
 * 1). The response is always 200 with the same generic text — an attacker
 * cannot distinguish a registered address from an unregistered one. Rate
 * limit: 3 per IP+email per hour (same shape as forgot-password).
 */
export async function POST(req: Request) {
  try {
    const body = await readJsonBody(req);
    const input = parseBodyOr400(body, forgotPasswordSchema);
    const email = input.email.trim().toLowerCase();

    const limit = await consumeRateLimit(
      "forgotPassword",
      `${trustedForwardedIp(req.headers.get("x-forwarded-for")) ?? "unknown"}:${email}`
    );
    if (!limit.allowed) {
      return Response.json(
        { error: { code: "RATE_LIMITED", message: "Too many attempts. Please try again later." } },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
      );
    }

    const user = await prisma.user.findUnique({ where: { email } });
    if (user && !user.emailVerifiedAt) {
      const token = generateToken();
      await prisma.authToken.create({
        data: {
          userId: user.id,
          type: "EMAIL_VERIFY",
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + EMAIL_VERIFY_TOKEN_TTL_MS),
        },
      });
      const origin = process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? requestOrigin(req);
      const verificationUrl = `${origin.replace(/\/$/, "")}/api/auth/verify-email?token=${token}`;
      await sendEmail({ to: user.email, ...renderEmail({ kind: "verification", locale: user.locale === "ru" ? "ru" : "en", url: verificationUrl }) });
    }

    return Response.json({ ok: true, message: "If the address needs confirmation, a new link is on its way." });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
