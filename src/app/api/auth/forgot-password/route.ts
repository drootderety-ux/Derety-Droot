import { prisma } from "@/lib/prisma";
import { generateToken, hashToken } from "@/lib/tokens";
import { forgotPasswordSchema } from "@/lib/validation";

const PASSWORD_RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = forgotPasswordSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const email = parsed.data.email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });

  // Always answer 200 so the endpoint does not leak which emails are registered.
  if (user) {
    const token = generateToken();
    await prisma.authToken.create({
      data: {
        userId: user.id,
        type: "PASSWORD_RESET",
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + PASSWORD_RESET_TOKEN_TTL_MS),
      },
    });
    // Stage 6 will send the real email; for now the link is logged.
    console.log(`[email-stub] password reset link for ${email}: /reset-password?token=${token}`);
  }

  return Response.json({ ok: true });
}
