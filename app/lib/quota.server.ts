import { createHash } from "node:crypto";
import prisma from "../db.server";
import { PLANS, type PlanKey } from "./plans";

export function startOfMonthUtc(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export function oneHourAgo(now: Date = new Date()): Date {
  return new Date(now.getTime() - 60 * 60 * 1000);
}

/** Counts of in-flight + completed generations this calendar month and for this visitor's last hour. */
export async function getUsage(
  shop: string,
  ipHash: string | null,
  now: Date = new Date(),
): Promise<{ monthCount: number; hourCount: number }> {
  const [monthCount, hourCount] = await Promise.all([
    prisma.generation.count({
      where: {
        shop,
        createdAt: { gte: startOfMonthUtc(now) },
        status: { in: ["pending", "done"] },
      },
    }),
    ipHash
      ? prisma.generation.count({
          where: {
            shop,
            ipHash,
            createdAt: { gte: oneHourAgo(now) },
            status: { in: ["pending", "done"] },
          },
        })
      : Promise.resolve(0),
  ]);
  return { monthCount, hourCount };
}

/** Effective monthly quota = the lower of the merchant's own cap and the plan allowance. */
export function effectiveQuota(monthlyQuotaSetting: number, plan: PlanKey): number {
  const planQuota = PLANS[plan]?.quota ?? PLANS.free.quota;
  const setting = Number.isFinite(monthlyQuotaSetting) && monthlyQuotaSetting > 0 ? monthlyQuotaSetting : planQuota;
  return Math.max(1, Math.min(setting, planQuota));
}

/** Privacy-preserving visitor identifier for rate limiting. */
export function hashIp(ip: string | null): string | null {
  if (!ip) return null;
  const secret = process.env.SHOPIFY_API_SECRET || "dev-salt";
  return createHash("sha256").update(`${ip}:${secret}`).digest("hex").slice(0, 32);
}

export function clientIpFromHeaders(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return headers.get("cf-connecting-ip") || headers.get("x-real-ip") || null;
}
