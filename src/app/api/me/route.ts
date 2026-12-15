import { prisma } from "@/lib/prisma";
import { getEntitlements } from "@/config/pricing";
import { ApiError, apiErrorResponse, requireUserId } from "@/lib/api";
import { usagePeriod } from "@/lib/usage-period";

/**
 * Session profile + entitlements for the dashboard chrome: Free-limit banner,
 * watermark flag, and the month quota counter. UI state only — every mutating
 * route re-checks the plan server-side on its own.
 */
export async function GET() {
  try {
    const { userId } = await requireUserId();

    const [user, counter] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, locale: true, plan: true, proUntil: true },
      }),
      prisma.usageCounter.findUnique({
        where: { userId_period: { userId, period: usagePeriod() } },
        select: { quotesCreated: true },
      }),
    ]);
    if (!user) {
      throw new ApiError(401, "UNAUTHORIZED", "You must be signed in to do that.");
    }

    return Response.json({
      user: { id: user.id, email: user.email, locale: user.locale },
      entitlements: getEntitlements(user),
      usage: { period: usagePeriod(), quotesCreated: counter?.quotesCreated ?? 0 },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
