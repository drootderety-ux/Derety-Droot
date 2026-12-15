import { prisma } from "@/lib/prisma";
import { ApiError, apiErrorResponse, readJsonBody, requireUserId } from "@/lib/api";
import { parseBodyOr400 } from "@/lib/api-validation";
import { clientUpdateSchema } from "@/lib/validation";
import { requireOwnedClient } from "@/lib/owned-client";

type RouteContext = { params: { clientId: string } };

export async function GET(_req: Request, { params }: RouteContext) {
  try {
    const { userId } = await requireUserId();
    const { clientId } = params;
    const client = await requireOwnedClient(userId, clientId);

    const [quotes, approvedAggregate] = await Promise.all([
      prisma.quote.findMany({
        where: { userId, clientId, deletedAt: null },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          number: true,
          title: true,
          status: true,
          total: true,
          currency: true,
          issueDate: true,
        },
      }),
      // Approved total over all time, in minor units.
      prisma.quote.aggregate({
        where: { userId, clientId, deletedAt: null, status: "APPROVED" },
        _sum: { total: true },
      }),
    ]);

    return Response.json({
      client,
      quotes,
      approvedTotal: approvedAggregate._sum.total ?? 0,
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(req: Request, { params }: RouteContext) {
  try {
    const { userId } = await requireUserId();
    const { clientId } = params;
    await requireOwnedClient(userId, clientId);

    const input = parseBodyOr400(await readJsonBody(req), clientUpdateSchema);
    const client = await prisma.client.update({
      where: { id: clientId },
      data: input,
    });
    return Response.json({ client });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/** Soft delete: the row stays for existing quotes; lists exclude it. */
export async function DELETE(_req: Request, { params }: RouteContext) {
  try {
    const { userId } = await requireUserId();
    const { clientId } = params;
    await requireOwnedClient(userId, clientId);

    await prisma.client.update({
      where: { id: clientId },
      data: { deletedAt: new Date() },
    });
    return new Response(null, { status: 204 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
