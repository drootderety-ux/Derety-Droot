import { Prisma, type Payment } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { proUntilAfter } from "@/lib/billing/pro-until";
import { checkPromo, isPromoType, type PromoData } from "@/lib/billing/promo";
import { ApiError } from "@/lib/api-error";

/**
 * Transactional Pro grant — the single writer for completed payments.
 * Idempotency anchors: Payment.providerOrderId is unique, so a repeated
 * capture or a duplicate webhook for the same order can never extend
 * proUntil twice. Promo reservation is optimistic inside the same
 * transaction, so maxUses can never be exceeded.
 */

export const REFUND_ACCESS_NOTE =
  "Refunded — Pro access kept until the end of the paid period (Change #1: no auto-revocation).";

export interface PurchaseIntent {
  userId: string;
  plan: string;
  // "paypal" | "manual" | "mock"
  provider: string;
  providerOrderId: string;
  providerEventId: string | null;
  amountCents: number;
  currency: string;
  /** Base plan period from PRICING; promo days are added inside the transaction. */
  basePeriodDays: number;
  promoCode: string | null;
  now: Date;
}

export type GrantStatus = "GRANTED" | "ALREADY_PROCESSED";

export interface GrantResult {
  status: GrantStatus;
  payment: Payment;
  /** Set when this call extended the period. */
  proUntil?: Date;
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

async function grantInTransaction(
  tx: Prisma.TransactionClient,
  intent: PurchaseIntent
): Promise<GrantResult> {
  const existing = await tx.payment.findUnique({ where: { providerOrderId: intent.providerOrderId } });
  if (existing) return { status: "ALREADY_PROCESSED", payment: existing };

  // Promo reservation decides the extra days inside the same transaction: a
  // lapsed/exhausted promo grants the base period only — the paid amount is
  // still honored, and the reason lands in payment.meta + audit meta.
  let promoExtraDays = 0;
  let promoSkipped: string | null = null;
  if (intent.promoCode) {
    const promo = await tx.promoCode.findUnique({ where: { code: intent.promoCode } });
    const rejection = promo && isPromoType(promo.type) ? checkPromo(promo as PromoData, intent.now) : "PROMO_NOT_FOUND";
    if (rejection || !promo) {
      promoSkipped = rejection ?? "PROMO_NOT_FOUND";
    } else {
      const reserved = await tx.promoCode.updateMany({
        where: { code: promo.code, usedCount: promo.usedCount },
        data: { usedCount: { increment: 1 } },
      });
      if (reserved.count === 0) {
        promoSkipped = "PROMO_EXHAUSTED";
      } else if (promo.type === "EXTRA_DAYS") {
        promoExtraDays = promo.value;
      }
    }
  }
  const periodDays = intent.basePeriodDays + promoExtraDays;

  const user = await tx.user.findUnique({
    where: { id: intent.userId },
    select: { proUntil: true },
  });
  if (!user) {
    throw new ApiError(404, "NOT_FOUND", "User not found.");
  }
  const proUntil = proUntilAfter(user.proUntil, intent.now, periodDays);

  const payment = await tx.payment.create({
    data: {
      userId: intent.userId,
      provider: intent.provider,
      providerOrderId: intent.providerOrderId,
      providerEventId: intent.providerEventId,
      plan: intent.plan,
      amountCents: intent.amountCents,
      currency: intent.currency,
      periodDays,
      status: "COMPLETED",
      meta: { promoCode: intent.promoCode, promoSkipped },
    },
  });
  await tx.user.update({
    where: { id: intent.userId },
    data: { plan: "PRO", proUntil },
  });
  await logAudit(tx, {
    actorUserId: intent.userId,
    targetUserId: intent.userId,
    action: "PAYMENT_COMPLETED",
    meta: {
      provider: intent.provider,
      plan: intent.plan,
      amountCents: intent.amountCents,
      periodDays,
      promoCode: intent.promoCode,
      promoSkipped,
      providerOrderId: intent.providerOrderId,
      proUntil: proUntil.toISOString(),
    },
  });

  return { status: "GRANTED", payment, proUntil };
}

export async function completeProPurchase(intent: PurchaseIntent): Promise<GrantResult> {
  try {
    return await prisma.$transaction((tx) => grantInTransaction(tx, intent));
  } catch (error) {
    if (isUniqueViolation(error)) {
      // Two concurrent grants for the same order: the winner extended the
      // period, this call must not extend it a second time.
      const existing = await prisma.payment.findUnique({ where: { providerOrderId: intent.providerOrderId } });
      if (existing) return { status: "ALREADY_PROCESSED", payment: existing };
    }
    throw error;
  }
}

export type RefundStatus = "REFUNDED" | "ALREADY_PROCESSED" | "PAYMENT_NOT_FOUND";

export interface RefundEvent {
  providerOrderId: string;
  providerEventId: string;
  now: Date;
}

/**
 * Mark a payment refunded without revoking Pro: per Change #1 the user keeps
 * access until the end of the paid period, so proUntil stays untouched.
 */
export async function processRefundEvent(event: RefundEvent): Promise<RefundStatus> {
  try {
    return await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findUnique({ where: { providerOrderId: event.providerOrderId } });
      if (!payment) return "PAYMENT_NOT_FOUND";
      // providerEventId is the idempotency anchor for refund events.
      if (payment.status === "REFUNDED" || payment.providerEventId === event.providerEventId) {
        return "ALREADY_PROCESSED";
      }

      const meta = {
        ...(typeof payment.meta === "object" && payment.meta !== null ? payment.meta : {}),
        refundedAt: event.now.toISOString(),
        accessNote: REFUND_ACCESS_NOTE,
      };
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "REFUNDED",
          providerEventId: payment.providerEventId ?? event.providerEventId,
          meta,
        },
      });
      await logAudit(tx, {
        actorUserId: null,
        targetUserId: payment.userId,
        action: "PAYMENT_REFUNDED",
        meta: {
          providerOrderId: payment.providerOrderId,
          providerEventId: event.providerEventId,
          amountCents: payment.amountCents,
          accessNote: REFUND_ACCESS_NOTE,
        },
      });
      return "REFUNDED";
    });
  } catch (error) {
    if (isUniqueViolation(error)) return "ALREADY_PROCESSED";
    throw error;
  }
}
