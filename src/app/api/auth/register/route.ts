import { hash } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { generateToken, hashToken } from "@/lib/tokens";
import { registerSchema } from "@/lib/validation";

const EMAIL_VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }
  const { email, password, locale } = parsed.data;
  const normalizedEmail = email.trim().toLowerCase();

  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    return Response.json({ error: "An account with this email already exists" }, { status: 409 });
  }

  const passwordHash = await hash(password, 12);
  const user = await prisma.user.create({
    data: {
      email: normalizedEmail,
      passwordHash,
      locale,
      companyProfile: { create: { companyName: "" } },
      authTokens: {
        create: {
          type: "EMAIL_VERIFY",
          tokenHash: hashToken(generateToken()),
          expiresAt: new Date(Date.now() + EMAIL_VERIFY_TOKEN_TTL_MS),
        },
      },
    },
  });

  // Stage 6 will send the real verification email; for now it is logged.
  console.log(`[email-stub] verification link for ${user.email}: /api/auth/verify-email`);

  return Response.json({ userId: user.id }, { status: 201 });
}
