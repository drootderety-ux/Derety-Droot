import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, readJsonBody, requireAdmin } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { grantProSchema } from "@/lib/billing/validation";
import { PRICING } from "@/config/pricing";
import { proUntilAfter } from "@/lib/billing/pro-until";
import { lockUserRow } from "@/lib/billing/grant";
import { logAudit } from "@/lib/audit";
import { randomUUID } from "node:crypto";

/**
 * Manual Pro grant (Change #1): extends proUntil the same way a purchase
 * does — max(current, now) + plan period — and records ADMIN_GRANT_PRO.
 *
 * Stage 12 (owner requirement: учет ручных и оплаченных предоставлений):
 * the grant is ALSO materialized as a Payment row (provider "manual",
 * amountCents 0, meta.grantedProUntil) so refund accounting has a queryable
 * record of every grant. The row records the audit entry id in
 * meta.auditEntryId — the dedupe anchor that keeps a legacy ADMIN_GRANT_PRO
 * audit entry and its backfilled manual Payment row from being counted as
 * two grants. The User row is locked FOR UPDATE inside the transaction
 * (owner addendum #3) so a concurrent refund's access recompute cannot lose
 * this grant's update.
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  try {
    const { userId: actorUserId } = await requireAdmin();
    const input = parseBodyOr400(await readJsonBody(req), grantProSchema);

    const plan = PRICING[input.plan];
    const now = new Date();
    const result = await prisma.$transaction(async (tx) => {
      // Serialize against concurrent refunds / grants for the same user
      // (owner addendum #3, stage 14 fix 3) before reading proUntil — the
      // same single User-row lock every other access-changing transaction
      // takes as its first row lock.
      await lockUserRow(tx, params.id);
      const target = await tx.user.findUnique({
        where: { id: params.id },
        select: { id: true, email: true, proUntil: true },
      });
      if (!target) throw new ApiError(404, "NOT_FOUND", "User not found.");

      const proUntil = proUntilAfter(target.proUntil, now, plan.periodDays);
      await tx.user.update({ where: { id: target.id }, data: { plan: "PRO", proUntil } });
      const audit = await logAudit(tx, {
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
      await tx.payment.create({
        data: {
          userId: target.id,
          provider: "manual",
          providerOrderId: `manual-${randomUUID()}`,
          providerEventId: null,
          plan: plan.id,
          amountCents: 0,
          currency: plan.currency,
          periodDays: plan.periodDays,
          status: "COMPLETED",
          meta: {
            grantedProUntil: proUntil.toISOString(),
            manualGrant: true,
            comment: input.comment ?? null,
            auditEntryId: audit.id,
          },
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
