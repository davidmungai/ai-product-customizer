export type PlanKey = "free" | "starter" | "pro";

export interface PlanDef {
  key: PlanKey;
  /** Display name. Must match the plan name configured in Shopify App Pricing (managed pricing). */
  name: string;
  priceLabel: string;
  /** Generations included per calendar month. */
  quota: number;
  blurb: string;
}

export const PLAN_ORDER: PlanKey[] = ["free", "starter", "pro"];

export const PLANS: Record<PlanKey, PlanDef> = {
  free: {
    key: "free",
    name: "Free",
    priceLabel: "$0",
    quota: 30,
    blurb: "Try the customizer in your store with a small monthly allowance.",
  },
  starter: {
    key: "starter",
    name: "Starter",
    priceLabel: "$9.99/month",
    quota: 300,
    blurb: "For growing stores that want AI designs on every product page.",
  },
  pro: {
    key: "pro",
    name: "Pro",
    priceLabel: "$29.99/month",
    quota: 1500,
    blurb: "High-volume stores and peak season traffic.",
  },
};

export function isPlanKey(value: unknown): value is PlanKey {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(PLANS, value);
}

/** Map a Shopify subscription name (managed pricing) to a plan key, or null. */
export function planFromSubscriptionName(name: string | null | undefined): PlanKey | null {
  if (!name) return null;
  const normalized = String(name).trim().toLowerCase();
  for (const key of PLAN_ORDER) {
    if (PLANS[key].name.toLowerCase() === normalized) return key;
    if (key === normalized) return key;
  }
  return null;
}
