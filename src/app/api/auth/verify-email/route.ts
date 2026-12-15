import { prisma } from "@/lib/prisma";
import { hashToken } from "@/lib/tokens";

/**
 * Email verification (Этап 7): the registration flow logs a link with the raw
 * token (dev email stub — SMTP is intentionally not connected). Marking the
 * token used flips User.emailVerifiedAt; the page shows the outcome.
 */
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  if (!token) {
    return Response.redirect(new URL("/login", req.url), 302);
  }

  const authToken = await prisma.authToken.findUnique({ where: { tokenHash: hashToken(token) } });
  const valid = authToken && authToken.type === "EMAIL_VERIFY" && !authToken.usedAt && authToken.expiresAt >= new Date();

  if (valid) {
    await prisma.$transaction([
      prisma.user.update({ where: { id: authToken.userId }, data: { emailVerifiedAt: new Date() } }),
      prisma.authToken.update({ where: { id: authToken.id }, data: { usedAt: new Date() } }),
    ]);
    return Response.redirect(new URL("/settings/account?verified=1", req.url), 302);
  }

  return Response.redirect(new URL("/settings/account?verified=0", req.url), 302);
}
