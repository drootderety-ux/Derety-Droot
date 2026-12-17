import { getEntitlements, type EntitlementUser } from "@/config/pricing";
import { ApiError } from "@/lib/api-error";
import { prisma } from "@/lib/prisma";
import { usagePeriod } from "@/lib/usage-period";

/**
 * Server-side Free-plan limit gate. The UI may show counters, but this is the
 * only enforcement point — a crafted request must never bypass the plan.
 */
export async function assertWithinLimit(
  user: EntitlementUser,
  resource: "clients" | "catalogItems" | "quotes",
  currentCount: number
): Promise<void> {
  const entitlements = getEntitlements(user);
  const limit =
    resource === "clients"
      ? entitlements.maxClients
      : resource === "catalogItems"
        ? entitlements.maxCatalogItems
        : entitlements.maxQuotesPerMonth;
  if (limit === null || currentCount < limit) return;

  const message =
    resource === "clients"
      ? `You have reached the Free plan limit of ${limit} clients. Upgrade to Pro to add more.`
      : resource === "catalogItems"
        ? `You have reached the Free plan limit of ${limit} price list items. Upgrade to Pro to add more.`
        : `You have reached the Free plan limit of ${limit} documents per month. Upgrade to Pro for unlimited documents.`;

  throw new ApiError(402, "PLAN_LIMIT_REACHED", message);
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

/**
 * Atomic Free-quote gate (owner review item 8): check and increment are ONE
 * conditional updateMany — `where: { quotesCreated: { lt: limit } }`. Two
 * parallel creations can never both pass the boundary: when count is 0 the
 * quota is exhausted. Pro users are unlimited and skip the gate.
 */
export async function consumeQuoteQuota(userId: string, now: Date = new Date()): Promise<void> {
  const user = await getUserForLimits(userId);
  const entitlements = getEntitlements(user);
  const limit = entitlements.maxQuotesPerMonth;
  if (limit === null) return;

  const period = usagePeriod(now);
  const incremented = await prisma.usageCounter.updateMany({
    where: { userId, period, quotesCreated: { lt: limit } },
    data: { quotesCreated: { increment: 1 } },
  });
  if (incremented.count > 0) return;

  // No row this month yet (or the row raced away): create it — the unique
  // [userId, period] pair makes a lost create re-run the gate below.
  try {
    await prisma.usageCounter.create({
      data: { userId, period, quotesCreated: 1 },
    });
    return;
  } catch (error) {
    if ((error as { code?: string }).code !== "P2002") {
      throw error;
    }
  }

  // Stage 16: lost the create race — another parallel call created the row
  // and its count=1 IS our first consumed slot (the winner's create spent
  // one slot, not the whole quota). The conditional increment decides
  // fairly whether a slot remains under the cap; rejecting here would cap
  // parallel creations at 1 instead of `limit` (the hardening-concurrency
  // flake: 8 parallel calls under load all missed the row, one created it,
  // and the other seven were wrongly told PLAN_LIMIT_REACHED).
  const retry = await prisma.usageCounter.updateMany({
    where: { userId, period, quotesCreated: { lt: limit } },
    data: { quotesCreated: { increment: 1 } },
  });
  if (retry.count > 0) return;

  const message = `You have reached the Free plan limit of ${limit} documents per month. Upgrade to Pro for unlimited documents.`;
  throw new ApiError(402, "PLAN_LIMIT_REACHED", message);
}
