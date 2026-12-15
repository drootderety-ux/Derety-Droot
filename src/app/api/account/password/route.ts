import { compare, hash } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, readJsonBody, requireUserId } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { changePasswordSchema } from "@/lib/validation";

/**
 * Change password (Этап 7): verify the current password, then rehash. Existing
 * sessions stay valid (Auth.js JWT) — the spec does not require forced logout.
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
    await prisma.user.update({ where: { id: userId }, data: { passwordHash } });

    return Response.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
