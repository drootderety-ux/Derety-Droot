import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { apiErrorResponse, requireAdmin } from "@/lib/api";

const USERS_PAGE_SIZE = 20;

function parsePage(url: URL): number {
  const raw = Number.parseInt(url.searchParams.get("page") ?? "1", 10);
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

/**
 * Admin user list (Change #1): email search, plan/proUntil, registration
 * date, and resource counts. Requires admin — non-admins get 404 from the
 * guard so the area's existence stays hidden.
 */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const search = url.searchParams.get("search")?.trim() ?? "";
    const page = parsePage(url);

    const where: Prisma.UserWhereInput = search ? { email: { contains: search } } : {};
    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * USERS_PAGE_SIZE,
        take: USERS_PAGE_SIZE,
        select: {
          id: true,
          email: true,
          plan: true,
          proUntil: true,
          isAdmin: true,
          isActive: true,
          createdAt: true,
          _count: {
            select: {
              clients: { where: { deletedAt: null } },
              catalogItems: { where: { isArchived: false } },
              quotes: { where: { deletedAt: null } },
            },
          },
        },
      }),
      prisma.user.count({ where }),
    ]);

    return Response.json({
      users: users.map((user) => ({
        id: user.id,
        email: user.email,
        plan: user.plan,
        proUntil: user.proUntil?.toISOString() ?? null,
        isAdmin: user.isAdmin,
        isActive: user.isActive,
        createdAt: user.createdAt.toISOString(),
        counts: {
          clients: user._count.clients,
          catalogItems: user._count.catalogItems,
          quotes: user._count.quotes,
        },
      })),
      total,
      page,
      pageSize: USERS_PAGE_SIZE,
      pages: Math.max(1, Math.ceil(total / USERS_PAGE_SIZE)),
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
