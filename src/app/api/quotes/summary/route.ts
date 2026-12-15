import { prisma } from "@/lib/prisma";
import { apiErrorResponse, requireUserId } from "@/lib/api";
import { usagePeriod } from "@/lib/usage-period";
import { monthRangeFromPeriod, monthRangeUtc, summarizeMonth } from "@/lib/quote-summary";

/**
 * Dashboard month cards (ТЗ §4.5, FR-22): created vs issued vs approved for
 * one calendar month. Semantics of the sums live in quote-summary.ts; the
 * month is `?month=YYYY-MM` or the current UsageCounter period.
 */
export async function GET(req: Request) {
  try {
    const { userId } = await requireUserId();

    const requested = new URL(req.url).searchParams.get("month");
    const parsedRange = requested ? monthRangeFromPeriod(requested) : null;
    const range = parsedRange ?? monthRangeUtc(new Date());
    const period = parsedRange && requested ? requested : usagePeriod();

    const [quotes, counter] = await Promise.all([
      prisma.quote.findMany({
        where: { userId, deletedAt: null, issueDate: { gte: range.start, lt: range.end } },
        select: { status: true, total: true, issueDate: true },
      }),
      prisma.usageCounter.findUnique({
        where: { userId_period: { userId, period } },
        select: { quotesCreated: true },
      }),
    ]);

    return Response.json({
      period,
      quotesCreated: counter?.quotesCreated ?? 0,
      ...summarizeMonth(quotes, range),
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
