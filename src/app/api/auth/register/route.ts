import { hash } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, readJsonBody } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { registerSchema } from "@/lib/validation";
import { generateToken, hashToken } from "@/lib/tokens";
import { isProdEmailConfigured, sendEmail } from "@/lib/email/email";
import { renderEmail } from "@/lib/email/templates";
import { consumeRateLimit } from "@/lib/rate-limit";
import { trustedForwardedIp } from "@/lib/client-ip";
import { requestOrigin } from "@/lib/request-origin";

const EMAIL_VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Registration (owner review item 1): the response never reveals whether an
 * email is taken — always 200 with the same "check your inbox" text. A new
 * account is created and emailed when the address is free; an existing
 * address gets nothing here (resending a verification link is a separate,
 * equally non-revealing endpoint: POST /api/auth/resend-verification).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    }
    const { email, password, locale } = parsed.data;
    const normalizedEmail = email.trim().toLowerCase();

    // Rate limit BEFORE any DB work: 5/hour per IP.
    const limit = await consumeRateLimit("register", trustedForwardedIp(req.headers.get("x-forwarded-for")) ?? "unknown");
    if (!limit.allowed) {
      return Response.json(
        { error: { code: "RATE_LIMITED", message: "Too many attempts. Please try again later." } },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
      );
    }

    if (!isProdEmailConfigured() && process.env.NODE_ENV === "production") {
      // Registration requires a deliverable verification email; without SMTP
      // in production the flow cannot complete. Checked before the account
      // lookup so the status code cannot leak whether the address is free.
      throw new ApiError(503, "EMAIL_NOT_CONFIGURED", "Email delivery is not configured. Please try again later.");
    }

    const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existing) {
      // Same generic text as the success path — no account-existence signal.
      // bcrypt hashing matches the success path's dominant cost, so the
      // response time does not become an account-existence oracle (the
      // lookup itself is cheap on both paths).
      await hash(password, 12);
      return Response.json({ ok: true, message: "Check your inbox to confirm your email." });
    }

    const passwordHash = await hash(password, 12);
    // The raw token exists only in the logged link; the DB keeps the SHA-256 hash.
    const verificationToken = generateToken();
    const user = await prisma.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        locale,
        companyProfile: { create: { companyName: "" } },
        authTokens: {
          create: {
            type: "EMAIL_VERIFY",
            tokenHash: hashToken(verificationToken),
            expiresAt: new Date(Date.now() + EMAIL_VERIFY_TOKEN_TTL_MS),
          },
        },
      },
    });

    const origin = process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? requestOrigin(req);
    const verificationUrl = `${origin.replace(/\/$/, "")}/api/auth/verify-email?token=${verificationToken}`;
    await sendEmail({ to: user.email, ...renderEmail({ kind: "verification", locale, url: verificationUrl }) });

    return Response.json({ ok: true, message: "Check your inbox to confirm your email." });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
