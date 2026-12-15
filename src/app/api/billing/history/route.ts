import { prisma } from "@/lib/prisma";
import { getEntitlements } from "@/config/pricing";
import { ApiError, apiErrorResponse, requireUserId } from "@/lib/api";
import { isMockBillingEnabled, getPaypalConfig } from "@/lib/billing/config";
import { daysRemaining } from "@/lib/billing/pro-until";

/** The owner's payment history + current Pro status for /settings/billing. */
export async function GET() {
  try {
    const { userId } = await requireUserId();

    const [user, payments] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { plan: true, proUntil: true },
      }),
      prisma.payment.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          provider: true,
          plan: true,
          amountCents: true,
          currency: true,
          periodDays: true,
          status: true,
          createdAt: true,
        },
      }),
    ]);
    if (!user) {
      throw new ApiError(401, "UNAUTHORIZED", "You must be signed in to do that.");
    }

    const now = new Date();
    return Response.json({
      pro: {
        plan: user.plan,
        proUntil: user.proUntil?.toISOString() ?? null,
        daysRemaining: daysRemaining(user.proUntil, now),
      },
      entitlements: getEntitlements(user, now),
      payments: payments.map((payment) => ({
        ...payment,
        createdAt: payment.createdAt.toISOString(),
      })),
      billing: {
        configured: getPaypalConfig() !== null,
        mockEnabled: isMockBillingEnabled(),
      },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
