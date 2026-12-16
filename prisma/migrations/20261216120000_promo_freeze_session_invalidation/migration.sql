-- Stage 11 (owner review round 3): promo price freeze + instant session revocation.

-- Sessions issued before this moment are dead; password change and admin
-- deactivation stamp it. Null for all existing users = never invalidated.
ALTER TABLE "User" ADD COLUMN "sessionInvalidatedAt" TIMESTAMP(3);

-- Frozen expected price/promo terms per PayPal order: capture and the
-- webhook validate against this record instead of revalidating the promo.
CREATE TABLE "PaymentIntent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerOrderId" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "promoCode" TEXT,
    "expectedAmountCents" INTEGER NOT NULL,
    "expectedCurrency" TEXT NOT NULL,
    "basePeriodDays" INTEGER NOT NULL,
    "promoExtraDays" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentIntent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PaymentIntent_providerOrderId_key" ON "PaymentIntent"("providerOrderId");
CREATE INDEX "PaymentIntent_userId_createdAt_idx" ON "PaymentIntent"("userId", "createdAt");

ALTER TABLE "PaymentIntent" ADD CONSTRAINT "PaymentIntent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
