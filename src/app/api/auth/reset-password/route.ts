import { hash } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { hashToken } from "@/lib/tokens";
import { resetPasswordSchema } from "@/lib/validation";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = resetPasswordSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const { token, password } = parsed.data;
  const authToken = await prisma.authToken.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });

  if (!authToken || authToken.type !== "PASSWORD_RESET" || authToken.usedAt || authToken.expiresAt < new Date()) {
    return Response.json({ error: "This reset link is invalid or has expired" }, { status: 400 });
  }

  const passwordHash = await hash(password, 12);
  await prisma.$transaction([
    prisma.user.update({
      where: { id: authToken.userId },
      // Owner review round 3: a reset password revokes all sessions issued
      // so far — same rule as an in-app password change.
      data: { passwordHash, sessionInvalidatedAt: new Date() },
    }),
    prisma.authToken.update({ where: { id: authToken.id }, data: { usedAt: new Date() } }),
  ]);

  return Response.json({ ok: true });
}
