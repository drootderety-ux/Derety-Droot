-- Pending webhook events: the durable queue for PayPal refund events that
-- raced ahead of their payment record (stage 15). A queued event is
-- reprocessed by reconciliation until its payment exists; a unique
-- providerEventId makes replayed deliveries collapse into one row.
CREATE TABLE "PendingWebhookEvent" (
    "id" TEXT NOT NULL,
    "providerEventId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "orderId" TEXT,
    "captureId" TEXT,
    "amountCents" INTEGER,
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PendingWebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PendingWebhookEvent_providerEventId_key" ON "PendingWebhookEvent"("providerEventId");
CREATE INDEX "PendingWebhookEvent_processedAt_receivedAt_idx" ON "PendingWebhookEvent"("processedAt", "receivedAt");
