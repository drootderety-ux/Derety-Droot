import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { apiErrorResponse, requireAdmin } from "@/lib/api";
import { usagePeriod } from "@/lib/usage-period";

const PAYMENTS_PAGE_SIZE = 20;
const PAYMENT_PROVIDERS = ["paypal", "manual", "mock"] as const;
const PAYMENT_STATUSES = ["COMPLETED", "REFUNDED", "FAILED"] as const;

function parsePage(url: URL): number {
  const raw = Number.parseInt(url.searchParams.get("page") ?? "1", 10);
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

/**
 * All payments with provider/status filters, plus the collected total for
 * the current calendar month (completed payments only).
 */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const page = parsePage(url);

    const provider = url.searchParams.get("provider");
    const status = url.searchParams.get("status");

    const where: Prisma.PaymentWhereInput = {};
    if (provider && (PAYMENT_PROVIDERS as readonly string[]).includes(provider)) {
      where.provider = provider;
    }
    if (status && (PAYMENT_STATUSES as readonly string[]).includes(status)) {
      where.status = status;
    }

    const [payments, total, monthTotal] = await Promise.all([
      prisma.payment.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * PAYMENTS_PAGE_SIZE,
        take: PAYMENTS_PAGE_SIZE,
        select: {
          id: true,
          userId: true,
          user: { select: { email: true } },
          provider: true,
          providerOrderId: true,
          plan: true,
          amountCents: true,
          currency: true,
          periodDays: true,
          status: true,
          meta: true,
          createdAt: true,
        },
      }),
      prisma.payment.count({ where }),
      prisma.payment.aggregate({
        where: { status: "COMPLETED", createdAt: { gte: monthStart() } },
        _sum: { amountCents: true },
      }),
    ]);

    return Response.json({
      payments: payments.map((payment) => ({
        id: payment.id,
        userId: payment.userId,
        userEmail: payment.user.email,
        provider: payment.provider,
        providerOrderId: payment.providerOrderId,
        plan: payment.plan,
        amountCents: payment.amountCents,
        currency: payment.currency,
        periodDays: payment.periodDays,
        status: payment.status,
        meta: payment.meta,
        // Stage 12: legacy/unreliable grant data could not be recomputed on
        // refund — one boolean so an admin can spot the row (no new UI).
        refundNeedsManualReview:
          typeof payment.meta === "object" &&
          payment.meta !== null &&
          (payment.meta as { refundNeedsManualReview?: unknown }).refundNeedsManualReview === true,
        createdAt: payment.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize: PAYMENTS_PAGE_SIZE,
      pages: Math.max(1, Math.ceil(total / PAYMENTS_PAGE_SIZE)),
      monthSummary: {
        period: usagePeriod(),
        collectedCents: monthTotal._sum.amountCents ?? 0,
      },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

function monthStart(): Date {
  // usagePeriod() is "YYYY-MM" in UTC; derive the first day of that month.
  const period = usagePeriod();
  return new Date(`${period}-01T00:00:00.000Z`);
}
