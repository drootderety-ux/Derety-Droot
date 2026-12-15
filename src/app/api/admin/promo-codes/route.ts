import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, readJsonBody, requireAdmin } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { promoCodeUpsertSchema } from "@/lib/billing/validation";
import { logAudit } from "@/lib/audit";

const PROMO_PAGE_SIZE = 100;

/** Promo code list (admin). */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);

    const [promoCodes, total] = await Promise.all([
      prisma.promoCode.findMany({
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * PROMO_PAGE_SIZE,
        take: PROMO_PAGE_SIZE,
      }),
      prisma.promoCode.count(),
    ]);

    return Response.json({
      promoCodes: promoCodes.map((promo) => ({
        id: promo.id,
        code: promo.code,
        type: promo.type,
        value: promo.value,
        maxUses: promo.maxUses,
        usedCount: promo.usedCount,
        expiresAt: promo.expiresAt?.toISOString() ?? null,
        isActive: promo.isActive,
        createdAt: promo.createdAt.toISOString(),
      })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / PROMO_PAGE_SIZE)),
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/** Create a promo code (admin), audited. */
export async function POST(req: Request) {
  try {
    const { userId: actorUserId } = await requireAdmin();
    const input = parseBodyOr400(await readJsonBody(req), promoCodeUpsertSchema);

    const existing = await prisma.promoCode.findUnique({ where: { code: input.code } });
    if (existing) {
      throw new ApiError(409, "PROMO_CODE_EXISTS", "A promo code with this code already exists.");
    }

    const promo = await prisma.promoCode.create({
      data: {
        code: input.code,
        type: input.type,
        value: input.value,
        maxUses: input.maxUses,
        expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        isActive: input.isActive,
      },
    });
    await logAudit(prisma, {
      actorUserId,
      action: "ADMIN_PROMO_CREATED",
      meta: { promoCodeId: promo.id, code: promo.code, type: promo.type, value: promo.value, maxUses: promo.maxUses },
    });

    return Response.json({ id: promo.id, code: promo.code }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
