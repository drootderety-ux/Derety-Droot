import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, requireAdmin } from "@/lib/api";
import { logAudit } from "@/lib/audit";
import { lockUserRow } from "@/lib/billing/grant";

/**
 * Revoke Pro (Change #1): plan back to FREE and proUntil cleared. Data is
 * kept — after the change, over-limit records become read-only through the
 * entitlement gates, they are never deleted.
 *
 * Stage 14 fix 3: the revoke changes plan/proUntil, so it takes the same
 * User-row FOR UPDATE lock every other access-changing transaction uses —
 * a concurrent refund or purchase can no longer overwrite this write (or
 * be overwritten by it).
 */
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  try {
    const { userId: actorUserId } = await requireAdmin();

    const result = await prisma.$transaction(async (tx) => {
      await lockUserRow(tx, params.id);
      const target = await tx.user.findUnique({
        where: { id: params.id },
        select: { id: true, email: true, plan: true, proUntil: true },
      });
      if (!target) throw new ApiError(404, "NOT_FOUND", "User not found.");

      await tx.user.update({
        where: { id: target.id },
        data: { plan: "FREE", proUntil: null },
      });
      await logAudit(tx, {
        actorUserId,
        targetUserId: target.id,
        action: "ADMIN_REVOKE_PRO",
        meta: {
          previousPlan: target.plan,
          previousProUntil: target.proUntil?.toISOString() ?? null,
        },
      });
      return target;
    });

    return Response.json({ userId: result.id, email: result.email, plan: "FREE", proUntil: null });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
