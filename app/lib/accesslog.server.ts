import prisma from "../db.server";

/**
 * Access log for personal data (Shopify PCD "log access to personal data").
 * Records who touched an intake / proof / approval, without storing PII in logs.
 */

export type DataAccessActor = "merchant" | "buyer" | "system" | "webhook";

export async function logDataAccess(entry: {
  shop: string;
  actor: DataAccessActor;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
}): Promise<void> {
  try {
    await prisma.dataAccessLog.create({
      data: {
        shop: entry.shop,
        actor: entry.actor,
        action: entry.action,
        targetType: entry.targetType ?? null,
        targetId: entry.targetId ?? null,
      },
    });
  } catch (error) {
    console.warn(
      "[access-log] failed to write access record:",
      error instanceof Error ? error.message.slice(0, 160) : error,
    );
  }
}
