import { isPlanKey, planFromSubscriptionName, type PlanKey } from "./plans";
import type { AdminGraphql } from "./product.server";

/**
 * Plan resolution.
 *
 * Billing uses Shopify App Pricing (managed pricing): plans are configured in
 * the Dev Dashboard and Shopify hosts the plan selection page. Subscription
 * state is read from the Partner API Active Subscription query:
 *   https://shopify.dev/docs/api/partner/latest/objects/ActiveSubscription
 *
 * Required env vars for production billing:
 *   SHOPIFY_PARTNER_ORG_ID, SHOPIFY_PARTNER_API_ACCESS_TOKEN, SHOPIFY_APP_GID
 *   SHOPIFY_APP_HANDLE (to deep link to the hosted plan selection page)
 *
 * In local development you can set DEV_PLAN=starter|pro to preview plan-gated
 * limits without Partner credentials (ignored when NODE_ENV=production).
 */

export interface PlanResolution {
  plan: PlanKey;
  source: "partner-api" | "dev-env" | "default";
}

interface PartnerApiConfig {
  orgId: string;
  token: string;
  appGid: string;
  version: string;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const planCache = new Map<string, { plan: PlanKey; at: number }>();

function devPlanOverride(): PlanKey | null {
  if (process.env.NODE_ENV === "production") return null;
  const value = (process.env.DEV_PLAN || "").trim().toLowerCase();
  return isPlanKey(value) ? value : null;
}

export function partnerApiConfig(): PartnerApiConfig | null {
  const orgId = process.env.SHOPIFY_PARTNER_ORG_ID;
  const token = process.env.SHOPIFY_PARTNER_API_ACCESS_TOKEN;
  const appGid = process.env.SHOPIFY_APP_GID;
  if (!orgId || !token || !appGid) return null;
  return {
    orgId,
    token,
    appGid,
    version: process.env.SHOPIFY_PARTNER_API_VERSION || "2026-07",
  };
}

export function isBillingConfigured(): boolean {
  return Boolean(partnerApiConfig());
}

/** URL of the Shopify-hosted plan selection page (Shopify App Pricing), or null when not configured. */
export function appPricingPageUrl(shop: string): string | null {
  const handle = process.env.SHOPIFY_APP_HANDLE;
  if (!handle) return null;
  const storeHandle = shop.replace(/\.myshopify\.com$/i, "");
  return `https://admin.shopify.com/store/${storeHandle}/charges/${handle}/pricing_plans`;
}

async function fetchPartnerPlan(shopId: string, config: PartnerApiConfig): Promise<PlanKey> {
  const res = await fetch(
    `https://partners.shopify.com/${config.orgId}/api/${config.version}/graphql.json`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": config.token,
      },
      body: JSON.stringify({
        query: `query ActiveSubscription($appId: ID!, $shopId: ID!) {
          activeSubscription(appId: $appId, shopId: $shopId) {
            billingPeriod
            items { handle description }
          }
        }`,
        variables: { appId: config.appGid, shopId },
      }),
    },
  );
  if (!res.ok) {
    throw new Error(`Partner API HTTP ${res.status}`);
  }
  const payload = (await res.json()) as {
    data?: {
      activeSubscription?: {
        items?: Array<{ handle?: string | null; description?: string | null }>;
      } | null;
    };
    errors?: unknown;
  };
  if (payload.errors) {
    throw new Error(`Partner API errors: ${JSON.stringify(payload.errors).slice(0, 300)}`);
  }
  const subscription = payload.data?.activeSubscription;
  if (!subscription) return "free";
  for (const item of subscription.items ?? []) {
    const plan =
      planFromSubscriptionName(item.handle) || planFromSubscriptionName(item.description);
    if (plan) return plan;
  }
  return "free";
}

/** Resolve the shop's active plan (5-minute in-memory cache per shop). */
export async function resolvePlan({
  admin,
  shop,
}: {
  admin: AdminGraphql | null | undefined;
  shop: string;
}): Promise<PlanResolution> {
  const dev = devPlanOverride();
  if (dev) return { plan: dev, source: "dev-env" };

  const config = partnerApiConfig();
  if (!config || !admin) return { plan: "free", source: "default" };

  const cached = planCache.get(shop);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return { plan: cached.plan, source: "partner-api" };
  }

  try {
    const res = await admin.graphql(`#graphql
          query AiCustomizerShopGid { shop { id } }`);
    const payload = (await res.json()) as { data?: { shop?: { id?: string } } };
    const shopId = payload.data?.shop?.id;
    if (!shopId) throw new Error("Shop id unavailable");
    const plan = await fetchPartnerPlan(shopId, config);
    planCache.set(shop, { plan, at: Date.now() });
    return { plan, source: "partner-api" };
  } catch (error) {
    console.error("[ai-customizer] partner plan lookup failed, using free plan:", error);
    return { plan: "free", source: "default" };
  }
}
