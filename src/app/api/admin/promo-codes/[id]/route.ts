import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, readJsonBody, requireAdmin } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { promoCodeUpdateSchema } from "@/lib/billing/validation";
import { logAudit } from "@/lib/audit";

type RouteParams = { params: { id: string } };

/** Update a promo code (admin), audited. Unknown id → 404. */
export async function PATCH(req: Request, { params }: RouteParams) {
  try {
    const { userId: actorUserId } = await requireAdmin();
    const input = parseBodyOr400(await readJsonBody(req), promoCodeUpdateSchema);

    const promo = await prisma.promoCode.findUnique({ where: { id: params.id } });
    if (!promo) throw new ApiError(404, "NOT_FOUND", "Promo code not found.");

    if (input.code !== undefined && input.code !== promo.code) {
      const clash = await prisma.promoCode.findUnique({ where: { code: input.code } });
      if (clash) throw new ApiError(409, "PROMO_CODE_EXISTS", "A promo code with this code already exists.");
    }

    const updated = await prisma.promoCode.update({
      where: { id: promo.id },
      data: {
        ...(input.code !== undefined ? { code: input.code } : {}),
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(input.value !== undefined ? { value: input.value } : {}),
        ...(input.maxUses !== undefined ? { maxUses: input.maxUses } : {}),
        ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt ? new Date(input.expiresAt) : null } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
    await logAudit(prisma, {
      actorUserId,
      action: "ADMIN_PROMO_UPDATED",
      meta: { promoCodeId: updated.id, code: updated.code, isActive: updated.isActive },
    });

    return Response.json({ id: updated.id, code: updated.code });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/**
 * Delete a promo code (admin), audited. A code that has already been used is
 * kept forever — deleting it would erase the audit trail of its uses — so
 * such codes can only be deactivated.
 */
export async function DELETE(_req: Request, { params }: RouteParams) {
  try {
    const { userId: actorUserId } = await requireAdmin();

    const promo = await prisma.promoCode.findUnique({ where: { id: params.id } });
    if (!promo) throw new ApiError(404, "NOT_FOUND", "Promo code not found.");
    if (promo.usedCount > 0) {
      throw new ApiError(409, "PROMO_CODE_IN_USE", "This promo code has already been used and can only be deactivated.");
    }

    await prisma.$transaction(async (tx) => {
      await tx.promoCode.delete({ where: { id: promo.id } });
      await logAudit(tx, {
        actorUserId,
        action: "ADMIN_PROMO_DELETED",
        meta: { promoCodeId: promo.id, code: promo.code },
      });
    });

    return Response.json({ deleted: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
