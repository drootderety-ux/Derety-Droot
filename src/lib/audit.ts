import type { Prisma, PrismaClient } from "@prisma/client";

/**
 * Append a row to the audit journal (ТЗ: журнал аудита критичных операций).
 * Accepts a transaction client so the audit row commits atomically with the
 * action it records.
 */
export async function logAudit(
  db: Prisma.TransactionClient | PrismaClient,
  data: {
    actorUserId: string | null;
    targetUserId?: string | null;
    action: string;
    meta?: Record<string, unknown>;
  }
): Promise<void> {
  await db.auditLog.create({
    data: {
      actorUserId: data.actorUserId,
      targetUserId: data.targetUserId ?? null,
      action: data.action,
      meta: (data.meta ?? {}) as Prisma.InputJsonValue,
    },
  });
}
