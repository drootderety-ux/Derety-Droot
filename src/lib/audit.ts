import type { Prisma, PrismaClient } from "@prisma/client";

/**
 * Append a row to the audit journal (ТЗ: журнал аудита критичных операций).
 * Accepts a transaction client so the audit row commits atomically with the
 * action it records. Returns the created entry so callers can cross-reference
 * it (e.g. a manual-grant Payment row records the audit entry id in its meta
 * for legacy-grant deduplication).
 */
export async function logAudit(
  db: Prisma.TransactionClient | PrismaClient,
  data: {
    actorUserId: string | null;
    targetUserId?: string | null;
    action: string;
    meta?: Record<string, unknown>;
  }
): Promise<{ id: string }> {
  const entry = await db.auditLog.create({
    data: {
      actorUserId: data.actorUserId,
      targetUserId: data.targetUserId ?? null,
      action: data.action,
      meta: (data.meta ?? {}) as Prisma.InputJsonValue,
    },
    select: { id: true },
  });
  return entry;
}
