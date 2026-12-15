import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, readJsonBody, requireAdmin } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { grantProSchema } from "@/lib/billing/validation";
import { PRICING } from "@/config/pricing";
import { proUntilAfter } from "@/lib/billing/pro-until";
import { logAudit } from "@/lib/audit";

/**
 * Manual Pro grant (Change #1): extends proUntil the same way a purchase
 * does — max(current, now) + plan period — and records ADMIN_GRANT_PRO.
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const { userId: actorUserId } = await requireAdmin();
    const input = parseBodyOr400(await readJsonBody(req), grantProSchema);

    const plan = PRICING[input.plan];
    const now = new Date();
    const result = await prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({
        where: { id: params.id },
        select: { id: true, email: true, proUntil: true },
      });
      if (!target) throw new ApiError(404, "NOT_FOUND", "User not found.");

      const proUntil = proUntilAfter(target.proUntil, now, plan.periodDays);
      await tx.user.update({ where: { id: target.id }, data: { plan: "PRO", proUntil } });
      await logAudit(tx, {
        actorUserId,
        targetUserId: target.id,
        action: "ADMIN_GRANT_PRO",
        meta: {
          plan: plan.id,
          periodDays: plan.periodDays,
          comment: input.comment ?? null,
          proUntil: proUntil.toISOString(),
        },
      });
      return { target, proUntil };
    });

    return Response.json({
      userId: result.target.id,
      email: result.target.email,
      plan: "PRO",
      proUntil: result.proUntil.toISOString(),
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
