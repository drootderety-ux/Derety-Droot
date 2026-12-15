import { ApiError } from "@/lib/api-error";
import { prisma } from "@/lib/prisma";

/**
 * Fetch a client scoped to the session user. An ID from the URL is a claim;
 * the userId filter is what makes cross-tenant access impossible.
 */
export async function requireOwnedClient(userId: string, clientId: string) {
  const client = await prisma.client.findFirst({
    where: { id: clientId, userId, deletedAt: null },
  });
  if (!client) {
    throw new ApiError(404, "NOT_FOUND", "Client not found.");
  }
  return client;
}
