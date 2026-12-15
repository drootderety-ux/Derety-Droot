import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, readJsonBody, requireUserId } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { catalogItemUpdateSchema } from "@/lib/validation";

type RouteContext = { params: { itemId: string } };

export async function PATCH(req: Request, { params }: RouteContext) {
  try {
    const { userId } = await requireUserId();
    const { itemId } = params;

    // userId filter: an item id from the URL is a claim, not a fact.
    const existing = await prisma.catalogItem.findFirst({ where: { id: itemId, userId } });
    if (!existing) {
      throw new ApiError(404, "NOT_FOUND", "Price list item not found.");
    }

    const input = parseBodyOr400(await readJsonBody(req), catalogItemUpdateSchema);
    const item = await prisma.catalogItem.update({ where: { id: itemId }, data: input });
    return Response.json({ item });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/** Archive instead of delete: items may be referenced by existing quotes. */
export async function DELETE(_req: Request, { params }: RouteContext) {
  try {
    const { userId } = await requireUserId();
    const { itemId } = params;

    const existing = await prisma.catalogItem.findFirst({ where: { id: itemId, userId } });
    if (!existing) {
      throw new ApiError(404, "NOT_FOUND", "Price list item not found.");
    }

    const item = await prisma.catalogItem.update({
      where: { id: itemId },
      data: { isArchived: true },
    });
    return Response.json({ item });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
