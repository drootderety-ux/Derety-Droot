import { apiErrorResponse, requireAdmin } from "@/lib/api";
import { listPendingRefunds, reconcilePendingRefunds } from "@/lib/billing/refund-queue";

/**
 * Internal admin surface for the pending-refund queue (stage 15).
 *
 * GET lists every unprocessed queued PayPal refund event — an orphan (an
 * order that never appears) stays here with a growing attempts count so a
 * human can see it instead of the event silently vanishing.
 *
 * POST runs one reconciliation pass now (the same reconcilePendingRefunds
 * the successful-capture path runs) and reports the outcome — the
 * acceptance harness calls this to complete a queued refund after its
 * payment exists.
 */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const pending = await listPendingRefunds();
    return Response.json({ pending });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    await requireAdmin();
    const result = await reconcilePendingRefunds();
    return Response.json({ reconciled: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
