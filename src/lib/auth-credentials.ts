import { compare } from "bcryptjs";
import { prisma } from "@/lib/prisma";

/**
 * Credential verification, extracted from the Auth.js provider so it can be
 * tested against a real database without booting next-auth (owner review
 * round 3).
 *
 * Account-existence policy: a missing account, a wrong password, and a
 * deactivated account all collapse into INVALID — the caller answers with
 * the same "invalid credentials" for each, so nothing leaks. The one
 * deliberate exception is VERIFY_EMAIL_PENDING: it is only ever returned
 * when the SUBMITTED PASSWORD IS CORRECT, so it reveals nothing to anyone
 * who cannot already pass the password check — and the login page needs it
 * to offer a fresh verification email instead of a dead end.
 */

export type CredentialCheck =
  | { status: "OK"; userId: string; email: string; isAdmin: boolean }
  | { status: "INVALID" }
  | { status: "VERIFY_EMAIL_PENDING" };

// Bcrypt work on a missing user keeps the response time flat so login
// timing cannot distinguish "no such account" from "wrong password".
const DUMMY_HASH = "$2a$12$C6UzMDM.H6dfI/f/IKcEeO7ZDZQj1Vp1p2b3c4d5e6f7g8h9i0jK";

export async function verifyCredentials(email: string, password: string): Promise<CredentialCheck> {
  const user = await prisma.user.findUnique({ where: { email } });
  const passwordMatches = user
    ? await compare(password, user.passwordHash)
    : compare(password, DUMMY_HASH);

  if (!user || !user.isActive || !(await passwordMatches)) {
    return { status: "INVALID" };
  }
  // Owner review round 3: an unconfirmed email cannot sign in at all.
  if (!user.emailVerifiedAt) {
    return { status: "VERIFY_EMAIL_PENDING" };
  }
  return { status: "OK", userId: user.id, email: user.email, isAdmin: user.isAdmin };
}
