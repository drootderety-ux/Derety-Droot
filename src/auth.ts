import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { CredentialsSignin } from "next-auth";
import { verifyCredentials } from "@/lib/auth-credentials";
import { clearLoginFailures, loginFailuresExceeded, recordLoginFailure } from "@/lib/rate-limit";
import { trustedForwardedIp } from "@/lib/client-ip";

/**
 * Surfaced to the login page as result.code — only ever thrown when the
 * submitted password was CORRECT, so it reveals nothing to anyone who could
 * not already pass the password check (see verifyCredentials).
 */
class VerifyEmailPendingError extends CredentialsSignin {
  code = "VERIFY_EMAIL_PENDING";
}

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

        // Owner review round 3: an unconfirmed email cannot sign in — and a
        // deactivated account stays a generic INVALID (see verifyCredentials
        // for the enumeration policy).
        const result = await verifyCredentials(email, password);
        if (result.status === "VERIFY_EMAIL_PENDING") {
          throw new VerifyEmailPendingError();
        }
        if (result.status === "INVALID") {
          recordLoginFailure(key);
          return null;
        }

        clearLoginFailures(key);
        return { id: result.userId, email: result.email, isAdmin: result.isAdmin };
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
      // Owner review round 3: expose the token's iat so every API request
      // can detect sessions invalidated after issuance (session-check.ts).
      if (typeof token.iat === "number") session.user.sessionIat = token.iat;
      return session;
    },
  },
});
