import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { getShopSettings } from "../lib/settings.server";
import {
  appPricingPageUrl,
  isBillingConfigured,
  resolvePlan,
} from "../lib/billing.server";
import { effectiveQuota, getUsage } from "../lib/quota.server";
import { PLANS, PLAN_ORDER } from "../lib/plans";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  const [settings, planInfo] = await Promise.all([
    getShopSettings(shop),
    resolvePlan({ admin, shop }),
  ]);
  const quota = effectiveQuota(settings.monthlyQuota, planInfo.plan);
  const usage = await getUsage(shop, null);

  return {
    currentPlan: planInfo.plan,
    planSource: planInfo.source,
    quota,
    monthCount: usage.monthCount,
    monthlyQuotaSetting: settings.monthlyQuota,
    billingConfigured: isBillingConfigured(),
    pricingUrl: appPricingPageUrl(shop),
    plans: PLAN_ORDER.map((key) => ({ ...PLANS[key], quota: PLANS[key].quota })),
  };
};

export default function BillingPage() {
  const data = useLoaderData<typeof loader>();
  const remaining = Math.max(0, data.quota - data.monthCount);

  return (
    <s-page heading="Billing & usage">
      <s-section heading={`Current plan: ${PLANS[data.currentPlan].name}`}>
        <s-stack direction="block" gap="base">
          <s-paragraph>
            {data.monthCount} of {data.quota} AI designs used this month ({remaining} remaining).
          </s-paragraph>
          <s-progress
            value={Math.min(data.monthCount, data.quota)}
            max={data.quota}
            accessibilityLabel="Monthly AI design usage"
          />
          <s-paragraph>
            Your effective quota is the lower of your plan allowance and the store cap in Settings (
            {data.monthlyQuotaSetting}).
          </s-paragraph>

          {data.pricingUrl ? (
            <div>
              <s-button href={data.pricingUrl} target="_top">
                Manage plan
              </s-button>
            </div>
          ) : (
            <s-banner tone="warning" heading="Plan selection page not linked">
              <s-paragraph>
                Set SHOPIFY_APP_HANDLE to your app&apos;s handle to link the Shopify-hosted plan
                selection page here, and configure plans under Shopify App Pricing in the Dev
                Dashboard.
              </s-paragraph>
            </s-banner>
          )}

          {!data.billingConfigured && (
            <s-banner tone="info" heading="Billing status source">
              <s-paragraph>
                Subscription status is read from the Partner API when SHOPIFY_PARTNER_ORG_ID,
                SHOPIFY_PARTNER_API_ACCESS_TOKEN and SHOPIFY_APP_GID are set. Until then this store
                is treated as {PLANS[data.currentPlan].name}.
              </s-paragraph>
            </s-banner>
          )}
        </s-stack>
      </s-section>

      <s-section heading="Plans">
        <s-stack direction="block" gap="base">
          {data.plans.map((plan) => (
            <s-box key={plan.key} padding="base" borderWidth="base" borderRadius="base">
              <s-stack direction="block" gap="base">
                <s-stack direction="inline" gap="base">
                  <div style={{ fontWeight: 600 }}>{plan.name}</div>
                  {plan.key === data.currentPlan && <s-badge tone="success">Current</s-badge>}
                </s-stack>
                <div>
                  {plan.priceLabel} · {plan.quota.toLocaleString()} AI designs per month
                </div>
                <s-paragraph>{plan.blurb}</s-paragraph>
                {data.pricingUrl && plan.key !== data.currentPlan && (
                  <div>
                    <s-button href={data.pricingUrl} target="_top" variant="secondary">
                      Choose {plan.name}
                    </s-button>
                  </div>
                )}
              </s-stack>
            </s-box>
          ))}
        </s-stack>
      </s-section>
    </s-page>
  );
}
