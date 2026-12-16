import { compare, hash } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, readJsonBody, requireUserId } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { changePasswordSchema } from "@/lib/validation";

/**
 * Change password: verify the current password, then rehash. Owner review
 * round 3: the password change also invalidates every session issued so far
 * (User.sessionInvalidatedAt vs token.iat, checked on every API request) —
 * the current session included, so the user signs in again with the new
 * password.
 */
export async function POST(req: Request) {
  try {
    const { userId } = await requireUserId();
    const { currentPassword, newPassword } = parseBodyOr400(await readJsonBody(req), changePasswordSchema);

    const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
    if (!user) throw new ApiError(401, "UNAUTHORIZED", "You must be signed in to do that.");

    const currentMatches = await compare(currentPassword, user.passwordHash);
    if (!currentMatches) {
      throw new ApiError(400, "WRONG_CURRENT_PASSWORD", "Current password is incorrect");
    }

    const passwordHash = await hash(newPassword, 12);
    await prisma.user.update({
      where: { id: userId },
      data: { passwordHash, sessionInvalidatedAt: new Date() },
    });

    return Response.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
