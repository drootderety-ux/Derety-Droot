import { getEntitlements, type EntitlementUser } from "@/config/pricing";
import { ApiError } from "@/lib/api-error";
import { prisma } from "@/lib/prisma";

/**
 * Server-side Free-plan limit gate. The UI may show counters, but this is the
 * only enforcement point — a crafted request must never bypass the plan.
 */
export async function assertWithinLimit(
  user: EntitlementUser,
  resource: "clients" | "catalogItems",
  currentCount: number
): Promise<void> {
  const entitlements = getEntitlements(user);
  const limit =
    resource === "clients" ? entitlements.maxClients : entitlements.maxCatalogItems;
  if (limit === null || currentCount < limit) return;

  throw new ApiError(
    402,
    "PLAN_LIMIT_REACHED",
    resource === "clients"
      ? `You have reached the Free plan limit of ${limit} clients. Upgrade to Pro to add more.`
      : `You have reached the Free plan limit of ${limit} price list items. Upgrade to Pro to add more.`
  );
}

export async function getUserForLimits(userId: string): Promise<EntitlementUser> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { plan: true, proUntil: true },
  });
  if (!user) {
    throw new ApiError(401, "UNAUTHORIZED", "You must be signed in to do that.");
  }
  return user;
}
