import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, readJsonBody } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { forgotPasswordSchema } from "@/lib/validation";
import { generateToken, hashToken } from "@/lib/tokens";
import { isProdEmailConfigured, sendEmail } from "@/lib/email/email";
import { renderEmail } from "@/lib/email/templates";
import { consumeRateLimit } from "@/lib/rate-limit";
import { trustedForwardedIp } from "@/lib/client-ip";
import { requestOrigin } from "@/lib/request-origin";

const PASSWORD_RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

/**
 * Password reset request (owner review item 1): real SMTP delivery, 3 per
 * IP+email per hour, and the response stays 200 with generic text so the
 * endpoint does not leak which emails are registered.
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

    if (!isProdEmailConfigured() && process.env.NODE_ENV === "production") {
      // Reset requires a deliverable email; without SMTP in production the
      // flow cannot complete — 503 instead of a silent console log. Checked
      // before the account lookup so the answer cannot leak whether the
      // address is registered.
      throw new ApiError(503, "EMAIL_NOT_CONFIGURED", "Email delivery is not configured. Please try again later.");
    }

    const user = await prisma.user.findUnique({ where: { email } });

    if (user) {
      if (!user.isActive) {
        // Deactivated accounts get the same generic response; no email, no hint.
        return Response.json({ ok: true, message: "If the address is registered, a reset link is on its way." });
      }
      const token = generateToken();
      await prisma.authToken.create({
        data: {
          userId: user.id,
          type: "PASSWORD_RESET",
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + PASSWORD_RESET_TOKEN_TTL_MS),
        },
      });
      const origin = process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? requestOrigin(req);
      const resetUrl = `${origin.replace(/\/$/, "")}/reset-password?token=${token}`;
      await sendEmail({
        to: user.email,
        ...renderEmail({ kind: "passwordReset", locale: user.locale === "ru" ? "ru" : "en", url: resetUrl }),
      });
    }

    return Response.json({ ok: true, message: "If the address is registered, a reset link is on its way." });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
