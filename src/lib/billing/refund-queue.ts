/**
 * Durable queue for PayPal refund events that arrive before their payment
 * record exists (stage 15 — the owner-reported lost-refund defect).
 *
 * The race: a PAYMENT.CAPTURE.REFUNDED webhook can beat the capture flow
 * (or be delivered out of order), so processRefundEvent finds no Payment
 * row for the order. Before this queue the webhook swallowed that as a 2xx
 * "handled" answer — PayPal stopped retrying and the refund was lost
 * forever: the user kept Pro days PayPal had already given back.
 *
 * Now: a PAYMENT_NOT_FOUND refund is persisted in PendingWebhookEvent and
 * the webhook answers non-2xx so PayPal's own retry schedule also keeps
 * redelivering (belt and suspenders). Reconciliation — at the end of every
 * successful capture and via the internal admin endpoint — reprocesses
 * queued events; idempotency rests on the unique providerEventId here and
 * on the existing meta.refundEventIds anchor in processRefundEvent.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import {
  processRefundEvent,
  recordRefundUnprocessable,
  resolveRefundOrderIdByCaptureId,
} from "@/lib/billing/grant";
import { mapPaypalEvent } from "@/lib/billing/webhook-event";

/** PayPal event type this queue handles. */
const REFUND_EVENT_KIND = "PAYMENT.CAPTURE.REFUNDED";

export type RefundOutcome =
  | { status: "PROCESSED"; refundStatus: "REFUNDED" | "ALREADY_PROCESSED" | "NOT_REFUNDABLE" }
  | { status: "PAYMENT_NOT_FOUND" }
  | { status: "UNPROCESSABLE"; reason: "missing amount" | "missing order id" };

/**
 * The single refund-processing path shared by the webhook route and the
 * reconciliation pass: resolve the order id (payload order id first, then
 * the capture-id fallback against stored payments) and hand the event to
 * processRefundEvent. PAYMENT_NOT_FOUND is returned to the caller instead
 * of swallowed — the queue decides what happens next.
 */
export async function handleRefundEvent(input: {
  eventId: string;
  refundId: string;
  orderId: string | null;
  captureId: string | null;
  amountCents: number | null;
}): Promise<RefundOutcome> {
  if (input.amountCents === null) {
    // Without an amount the refund math can never run (stage 14 fix 4: a
    // full refund is never inferred) — unprocessable now and forever.
    return { status: "UNPROCESSABLE", reason: "missing amount" };
  }

  let providerOrderId = input.orderId;
  if (!providerOrderId && input.captureId) {
    // Fallback: payload omitted supplementary_data.related_ids.order_id but
    // carries a capture id — resolve the payment by the capture id the
    // capture route stored in providerEventId.
    providerOrderId = await resolveRefundOrderIdByCaptureId(input.captureId);
  }
  if (!providerOrderId) {
    // No order id and no capture id: nothing to ever resolve the refund
    // against — unprocessable. A capture id whose payment has not landed
    // yet is the reverse: the capture may still appear, so treat it like
    // PAYMENT_NOT_FOUND and let reconciliation retry the resolution.
    if (input.captureId) return { status: "PAYMENT_NOT_FOUND" };
    return { status: "UNPROCESSABLE", reason: "missing order id" };
  }

  const refundStatus = await processRefundEvent({
    providerOrderId,
    providerEventId: input.eventId,
    amountCents: input.amountCents,
    now: new Date(),
  });
  if (refundStatus === "PAYMENT_NOT_FOUND") return { status: "PAYMENT_NOT_FOUND" };
  return { status: "PROCESSED", refundStatus };
}

/**
 * Persist a refund event that cannot be processed yet. Idempotent under
 * replays: providerEventId is unique, so a second delivery of the same
 * event returns ALREADY_QUEUED instead of creating a second row.
 */
export async function queuePendingRefund(input: {
  eventId: string;
  refundId: string;
  orderId: string | null;
  captureId: string | null;
  amountCents: number | null;
  /** Raw verified webhook body — the source of truth for reprocessing. */
  payload: unknown;
}): Promise<"QUEUED" | "ALREADY_QUEUED"> {
  try {
    await prisma.pendingWebhookEvent.create({
      data: {
        providerEventId: input.eventId,
        kind: REFUND_EVENT_KIND,
        orderId: input.orderId,
        captureId: input.captureId,
        amountCents: input.amountCents,
        payload: input.payload as Prisma.InputJsonValue,
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return "ALREADY_QUEUED";
    }
    throw error;
  }
  await logAudit(prisma, {
    actorUserId: null,
    targetUserId: null,
    action: "PAYMENT_REFUND_QUEUED",
    meta: {
      eventId: input.eventId,
      refundId: input.refundId,
      orderId: input.orderId,
      captureId: input.captureId,
      amountCents: input.amountCents,
      reason: "payment not found at delivery time",
    },
  });
  return "QUEUED";
}

export interface ReconcileResult {
  /** Events marked processed this pass. */
  processed: number;
  /** Events that stayed pending (payment still missing, or an error). */
  failed: number;
}

/**
 * Reprocess every unprocessed pending refund event. Safe to call
 * concurrently and after replays: a processed refund short-circuits to
 * ALREADY_PROCESSED in processRefundEvent (meta.refundEventIds anchor), and
 * marking processedAt twice is a no-op. Failed attempts increment the
 * row's attempts and leave it pending — an orphan stays visible with
 * growing attempts until a human intervenes.
 */
export async function reconcilePendingRefunds(): Promise<ReconcileResult> {
  const pending = await prisma.pendingWebhookEvent.findMany({
    where: { processedAt: null },
    orderBy: { receivedAt: "asc" },
  });

  let processed = 0;
  let failed = 0;
  for (const row of pending) {
    try {
      const outcome = await reprocessQueuedEvent(row);
      if (outcome.status === "PROCESSED") {
        await prisma.pendingWebhookEvent.update({
          where: { id: row.id },
          data: { processedAt: new Date(), lastError: null },
        });
        processed++;
      } else {
        await prisma.pendingWebhookEvent.update({
          where: { id: row.id },
          data: {
            attempts: { increment: 1 },
            lastError: outcome.status === "UNPROCESSABLE" ? `unprocessable: ${outcome.reason}` : "payment not found",
          },
        });
        failed++;
      }
    } catch (error) {
      console.error(`refund-queue: reconciliation failed for event ${row.providerEventId}`, error);
      await prisma.pendingWebhookEvent.update({
        where: { id: row.id },
        data: {
          attempts: { increment: 1 },
          lastError: error instanceof Error ? error.message : "unknown reconciliation error",
        },
      });
      failed++;
    }
  }
  return { processed, failed };
}

async function reprocessQueuedEvent(row: {
  id: string;
  providerEventId: string;
  kind: string;
  payload: unknown;
}): Promise<RefundOutcome> {
  if (row.kind !== REFUND_EVENT_KIND) {
    return { status: "UNPROCESSABLE", reason: "missing order id" };
  }
  // The payload is the raw verified PayPal body — re-map it through the
  // same pure mapper the webhook used, so reprocessing follows the exact
  // live path (amount parsing, order/capture id resolution included).
  const mapped = mapPaypalEvent(row.payload);
  if (mapped.kind !== "CAPTURE_REFUNDED") {
    return { status: "UNPROCESSABLE", reason: "missing order id" };
  }
  const outcome = await handleRefundEvent({
    eventId: mapped.eventId,
    refundId: mapped.refundId,
    orderId: mapped.orderId,
    captureId: mapped.captureId,
    amountCents: mapped.amountCents,
  });
  // A queued event that turns out unprocessable (e.g. it only ever had a
  // capture id and the payment never materialized) gets the same audit
  // trail as the webhook path — then stays pending with attempts++.
  if (outcome.status === "UNPROCESSABLE") {
    await recordRefundUnprocessable({
      eventId: mapped.eventId,
      refundId: mapped.refundId,
      orderId: mapped.orderId,
      captureId: mapped.captureId,
      reason: outcome.reason,
    });
  }
  return outcome;
}

/**
 * The admin-visible side of the queue: every event still waiting for its
 * payment, oldest first. An orphan (an order that never appears) shows up
 * here with a growing attempts count instead of disappearing.
 */
export async function listPendingRefunds() {
  return prisma.pendingWebhookEvent.findMany({
    where: { processedAt: null },
    orderBy: { receivedAt: "asc" },
    select: {
      id: true,
      providerEventId: true,
      kind: true,
      orderId: true,
      captureId: true,
      amountCents: true,
      attempts: true,
      lastError: true,
      receivedAt: true,
    },
  });
}
