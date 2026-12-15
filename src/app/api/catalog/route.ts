import { prisma } from "@/lib/prisma";
import { apiErrorResponse, readJsonBody, requireUserId } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { catalogItemCreateSchema } from "@/lib/validation";
import { assertWithinLimit, getUserForLimits } from "@/lib/plan-limits";
import type { Prisma } from "@prisma/client";

const PAGE_SIZE = 50;

export async function GET(req: Request) {
  try {
    const { userId } = await requireUserId();
    const url = new URL(req.url);
    const search = url.searchParams.get("search")?.trim() ?? "";
    const archiveFilter = url.searchParams.get("archived") === "true";
    const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);

    const where: Prisma.CatalogItemWhereInput = { userId, isArchived: archiveFilter };
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { category: { contains: search } },
        { description: { contains: search } },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.catalogItem.findMany({
        where,
        orderBy: { name: "asc" },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
      prisma.catalogItem.count({ where }),
    ]);

    return Response.json({ items, total, page, pageSize: PAGE_SIZE });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const { userId } = await requireUserId();
    const input = parseBodyOr400(await readJsonBody(req), catalogItemCreateSchema);

    const user = await getUserForLimits(userId);
    const currentCount = await prisma.catalogItem.count({ where: { userId } });
    await assertWithinLimit(user, "catalogItems", currentCount);

    const item = await prisma.catalogItem.create({ data: { userId, ...input } });
    return Response.json({ item }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
