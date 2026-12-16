import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, readJsonBody, requireAdmin } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { setActiveSchema } from "@/lib/billing/validation";
import { logAudit } from "@/lib/audit";

/**
 * Activate / deactivate a user (Change #1). A deactivated account cannot
 * sign in (checked in auth); its data stays. An admin cannot deactivate
 * themselves — that would lock out the only admin.
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const { userId: actorUserId } = await requireAdmin();
    const input = parseBodyOr400(await readJsonBody(req), setActiveSchema);
    if (input.isActive === false && params.id === actorUserId) {
      throw new ApiError(400, "ADMIN_SELF_DEACTIVATE", "You cannot deactivate your own account.");
    }

    const result = await prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({
        where: { id: params.id },
        select: { id: true, email: true, isActive: true },
      });
      if (!target) throw new ApiError(404, "NOT_FOUND", "User not found.");

      await tx.user.update({
        where: { id: target.id },
        data: {
          isActive: input.isActive,
          // Owner review round 3: deactivation revokes live sessions
          // immediately (token.iat vs sessionInvalidatedAt on every request).
          ...(input.isActive ? {} : { sessionInvalidatedAt: new Date() }),
        },
      });
      await logAudit(tx, {
        actorUserId,
        targetUserId: target.id,
        action: input.isActive ? "ADMIN_ACTIVATE_USER" : "ADMIN_DEACTIVATE_USER",
        meta: { previousIsActive: target.isActive },
      });
      return target;
    });

    return Response.json({ userId: result.id, email: result.email, isActive: input.isActive });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
