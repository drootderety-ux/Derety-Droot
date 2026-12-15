import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { apiErrorResponse, requireAdmin } from "@/lib/api";

const AUDIT_PAGE_SIZE = 50;

/**
 * Audit journal (Change #1): latest critical actions with actor/target email
 * and an action filter, e.g. ?action=PAYMENT_COMPLETED or ACTION prefix.
 */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
    const action = url.searchParams.get("action")?.trim() ?? "";

    const where: Prisma.AuditLogWhereInput = action ? { action: { contains: action } } : {};

    const [entries, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * AUDIT_PAGE_SIZE,
        take: AUDIT_PAGE_SIZE,
        select: {
          id: true,
          action: true,
          meta: true,
          createdAt: true,
          actor: { select: { email: true } },
          target: { select: { email: true } },
        },
      }),
      prisma.auditLog.count({ where }),
    ]);

    return Response.json({
      entries: entries.map((entry) => ({
        id: entry.id,
        action: entry.action,
        meta: entry.meta,
        actorEmail: entry.actor?.email ?? null,
        targetEmail: entry.target?.email ?? null,
        createdAt: entry.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize: AUDIT_PAGE_SIZE,
      pages: Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE)),
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
