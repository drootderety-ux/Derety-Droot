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
  "Refunded — access recomputed from the remaining paid periods (owner review round 4: a refund cuts exactly its own period).";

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
  /**
   * Promo terms frozen at PayPal-order creation (owner review round 3): the
   * order keeps its promised period even if the code expires or exhausts
   * before capture. When absent (old/manual orders), the promo is
   * revalidated inside the transaction as before.
   */
  frozenPromo?: FrozenPromo | null;
  now: Date;
}

export type GrantStatus = "GRANTED" | "ALREADY_PROCESSED";

/** Promo terms frozen at order creation — see PurchaseIntent.frozenPromo. */
export interface FrozenPromo {
  code: string;
  /** EXTRA_DAYS bonus promised at order creation; 0 for other promo types. */
  extraDays: number;
}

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
  let promoOverdrawn = false;
  if (intent.frozenPromo) {
    // Owner review round 3 (price freeze): the promo was validated ONCE at
    // order creation, so lapsing/exhaustion afterwards never changes the
    // agreed terms — the client paid the frozen amount and receives the
    // frozen period. usedCount is still reserved atomically here and can
    // never run twice for the same order (the whole grant executes at most
    // once per unique providerOrderId). A lost race against another order
    // consuming the last use is recorded as promoOverdrawn, not blocking:
    // maxUses is never exceeded, and no payment is left without a result.
    promoExtraDays = intent.frozenPromo.extraDays;
    const promo = await tx.promoCode.findUnique({ where: { code: intent.frozenPromo.code } });
    if (promo && isPromoType(promo.type)) {
      // Bounded optimistic reservation: never increment past maxUses.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (promo.maxUses !== null && promo.usedCount >= promo.maxUses) {
          promoOverdrawn = true;
          break;
        }
        const reserved = await tx.promoCode.updateMany({
          where: { code: promo.code, usedCount: promo.usedCount },
          data: { usedCount: { increment: 1 } },
        });
        if (reserved.count > 0) break;
        // Lost a concurrent increment — re-read and retry within bounds.
        const fresh = await tx.promoCode.findUnique({ where: { code: promo.code } });
        if (!fresh) break;
        promo.usedCount = fresh.usedCount;
        if (attempt === 2) promoOverdrawn = true;
      }
    }
  } else if (intent.promoCode) {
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
  // Owner review item 7: remember what proUntil was BEFORE this purchase —
  // a later refund restores exactly this value (period stacking survives:
  // the refund of purchase N returns the user to where purchase N-1 left them).
  const previousProUntil = user.proUntil;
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
      meta: {
        promoCode: intent.promoCode,
        promoSkipped,
        promoOverdrawn: promoOverdrawn || undefined,
        previousProUntil: previousProUntil ? previousProUntil.toISOString() : null,
        // Owner review round 4: the period END this purchase granted. A later
        // refund recomputes access as the latest remaining grantedProUntil
        // across the user's still-paid payments — so refunding one purchase
        // can never erase access paid for by another.
        grantedProUntil: proUntil.toISOString(),
      },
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
      promoOverdrawn: promoOverdrawn || undefined,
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

export interface MismatchRecord {
  userId: string;
  plan: string;
  provider: string;
  providerOrderId: string;
  providerEventId: string | null;
  promoCode: string | null;
  amountCents: number;
  currency: string;
  expectedCents: number;
  expectedCurrency: string;
  now: Date;
}

/**
 * Owner review item 10: a captured amount/currency that does not match the
 * expected price must not grant Pro. The payment is recorded with status
 * MISMATCH (idempotent by providerOrderId, same anchor as a normal grant),
 * the audit log gets PAYMENT_AMOUNT_MISMATCH, and the mismatch is logged to
 * the console for the operator.
 */
export async function recordAmountMismatch(record: MismatchRecord): Promise<"RECORDED" | "ALREADY_PROCESSED"> {
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.payment.findUnique({ where: { providerOrderId: record.providerOrderId } });
      if (existing) return "ALREADY_PROCESSED";

      await tx.payment.create({
        data: {
          userId: record.userId,
          provider: record.provider,
          providerOrderId: record.providerOrderId,
          providerEventId: record.providerEventId,
          plan: record.plan,
          amountCents: record.amountCents,
          currency: record.currency,
          periodDays: 0,
          status: "MISMATCH",
          meta: {
            promoCode: record.promoCode,
            expectedCents: record.expectedCents,
            expectedCurrency: record.expectedCurrency,
            capturedCents: record.amountCents,
            capturedCurrency: record.currency,
          },
        },
      });
      await logAudit(tx, {
        actorUserId: null,
        targetUserId: record.userId,
        action: "PAYMENT_AMOUNT_MISMATCH",
        meta: {
          providerOrderId: record.providerOrderId,
          providerEventId: record.providerEventId,
          plan: record.plan,
          expectedCents: record.expectedCents,
          expectedCurrency: record.expectedCurrency,
          capturedCents: record.amountCents,
          capturedCurrency: record.currency,
          promoCode: record.promoCode,
        },
      });
      return "RECORDED";
    });
  } catch (error) {
    if (isUniqueViolation(error)) return "ALREADY_PROCESSED";
    throw error;
  }
}

/**
 * Mark a payment refunded and cut the granted period (owner review item 7,
 * reworked in round 4): the refund shortens access by exactly the refunded
 * purchase's own period. The new proUntil is the LATEST period end among the
 * user's remaining paid payments (each recorded meta.grantedProUntil at
 * grant time); when none remain or the latest already lapsed, the user
 * drops to FREE. Order-invariant: whatever order refunds arrive in, the
 * remaining paid periods decide the outcome — a refund can never erase
 * access paid for by another purchase. Idempotent by providerEventId.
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

      const existingMeta = typeof payment.meta === "object" && payment.meta !== null ? payment.meta : {};

      // Latest period end still paid for by OTHER payments (status COMPLETED,
      // i.e. not REFUNDED; MISMATCH payments granted nothing and carry no
      // grantedProUntil, so they are excluded by construction). Payments from
      // before grantedProUntil was recorded (round 4) keep only the old
      // previousProUntil meta; their period end cannot be reconstructed
      // reliably, so they contribute nothing — a mixed stack stays anchored
      // to the periods we can measure.
      const otherPayments = await tx.payment.findMany({
        where: { userId: payment.userId, status: "COMPLETED", id: { not: payment.id } },
        select: { meta: true },
      });
      let remainingUntilMs = 0;
      for (const other of otherPayments) {
        const otherMeta = typeof other.meta === "object" && other.meta !== null ? other.meta : {};
        const raw = (otherMeta as { grantedProUntil?: unknown }).grantedProUntil;
        const untilMs = typeof raw === "string" ? new Date(raw).getTime() : Number.NaN;
        if (!Number.isNaN(untilMs) && untilMs > remainingUntilMs) remainingUntilMs = untilMs;
      }
      // No remaining paid period, or the latest one already lapsed → FREE.
      const proUntilAfterRefund = remainingUntilMs > event.now.getTime() ? new Date(remainingUntilMs) : null;
      const planNow = proUntilAfterRefund ? "PRO" : "FREE";

      const meta = {
        ...existingMeta,
        refundedAt: event.now.toISOString(),
        accessNote: REFUND_ACCESS_NOTE,
        proUntilAfterRefund: proUntilAfterRefund ? proUntilAfterRefund.toISOString() : null,
        planAfterRefund: planNow,
      };
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "REFUNDED",
          providerEventId: payment.providerEventId ?? event.providerEventId,
          meta,
        },
      });
      await tx.user.update({
        where: { id: payment.userId },
        data: { plan: planNow, proUntil: proUntilAfterRefund },
      });
      await logAudit(tx, {
        actorUserId: null,
        targetUserId: payment.userId,
        action: "PAYMENT_REFUNDED",
        meta: {
          providerOrderId: payment.providerOrderId,
          providerEventId: event.providerEventId,
          amountCents: payment.amountCents,
          proUntilAfterRefund: proUntilAfterRefund ? proUntilAfterRefund.toISOString() : null,
          planAfterRefund: planNow,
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
