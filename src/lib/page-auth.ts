import { auth } from "@/auth";
import { isSessionUsable } from "@/lib/session-check";
import { prisma } from "@/lib/prisma";

/**
 * Server-page counterpart of requireUserId (src/lib/api.ts) — owner review
 * round 4: API routes re-check session revocation on every request, but
 * server pages trusted the bare JWT, so a deactivated account or a session
 * revoked by a password change could still open document pages (quotes,
 * print, dashboard, settings, admin).
 *
 * Same push recheck, single source of truth: the userId from auth(), then a
 * live prisma lookup of isActive + sessionInvalidatedAt compared against the
 * token's iat. Returns the userId, or null when there is no usable session —
 * the page decides the response (redirect("/login") or notFound()).
 */
export async function getActivePageUser(): Promise<string | null> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { isActive: true, sessionInvalidatedAt: true },
  });
  if (!isSessionUsable(user, session.user.sessionIat)) return null;
  return userId;
}
