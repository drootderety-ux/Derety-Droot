import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, readJsonBody, requireUserId } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { clientCreateSchema } from "@/lib/validation";
import { assertWithinLimit, getUserForLimits } from "@/lib/plan-limits";
import type { Prisma } from "@prisma/client";

const PAGE_SIZE = 50;

export async function GET(req: Request) {
  try {
    const { userId } = await requireUserId();
    const url = new URL(req.url);
    const search = url.searchParams.get("search")?.trim() ?? "";
    const sort = url.searchParams.get("sort") === "createdAt" ? "createdAt" : "name";
    const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);

    const where: Prisma.ClientWhereInput = { userId, deletedAt: null };
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { email: { contains: search } },
        { phone: { contains: search } },
      ];
    }

    const [clients, total] = await Promise.all([
      prisma.client.findMany({
        where,
        orderBy: sort === "createdAt" ? { createdAt: "desc" } : { name: "asc" },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
      prisma.client.count({ where }),
    ]);

    return Response.json({ clients, total, page, pageSize: PAGE_SIZE });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const { userId } = await requireUserId();
    const input = parseBodyOr400(await readJsonBody(req), clientCreateSchema);

    const user = await getUserForLimits(userId);
    const currentCount = await prisma.client.count({ where: { userId, deletedAt: null } });
    await assertWithinLimit(user, "clients", currentCount);

    const client = await prisma.client.create({ data: { userId, ...input } });
    return Response.json({ client }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
