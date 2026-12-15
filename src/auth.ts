import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { compare } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { clearLoginFailures, loginFailuresExceeded, recordLoginFailure } from "@/lib/rate-limit";
import { trustedForwardedIp } from "@/lib/client-ip";

function clientIp(req: Request | undefined): string {
  // TRUSTED_PROXY_COUNT-aware: with 0 trusted proxies the XFF chain is never
  // trusted (spoofable), so the limiter key falls back to "unknown" — the
  // email part of the key still bounds per-account attacks.
  return trustedForwardedIp(req?.headers.get("x-forwarded-for") ?? null) ?? "unknown";
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: {
    strategy: "jwt",
    maxAge: 60 * 60 * 24 * 30, // 30 days
  },
  pages: {
    signIn: "/login",
  },
  providers: [
    Credentials({
      name: "Email and password",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, req) {
        const email = typeof credentials?.email === "string" ? credentials.email.trim().toLowerCase() : "";
        const password = typeof credentials?.password === "string" ? credentials.password : "";
        if (!email || !password) return null;

        const key = `${clientIp(req)}:${email}`;
        if (await loginFailuresExceeded(key)) return null;

        const user = await prisma.user.findUnique({ where: { email } });
        // Same bcrypt work on a missing user to avoid leaking existence via timing.
        const passwordMatches = user
          ? await compare(password, user.passwordHash)
          : compare(password, "$2a$12$C6UzMDM.H6dfI/f/IKcEeO7ZDZQj1Vp1p2b3c4d5e6f7g8h9i0jK");

        // Deactivated accounts authenticate like wrong credentials (Change #1:
        // admin can switch users off) — no signal that the account exists.
        if (!user || !user.isActive || !passwordMatches) {
          recordLoginFailure(key);
          return null;
        }

        clearLoginFailures(key);
        return { id: user.id, email: user.email, isAdmin: user.isAdmin };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.isAdmin = (user as { isAdmin?: boolean }).isAdmin === true;
      }
      return token;
    },
    session({ session, token }) {
      if (token.id) session.user.id = token.id as string;
      session.user.isAdmin = token.isAdmin === true;
      return session;
    },
  },
});
