import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getShopSettings } from "../lib/settings.server";
import { resolvePlan } from "../lib/billing.server";
import { effectiveQuota, getUsage } from "../lib/quota.server";
import { PLANS } from "../lib/plans";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const [settings, planInfo] = await Promise.all([
    getShopSettings(shop),
    resolvePlan({ admin, shop }),
  ]);
  const quota = effectiveQuota(settings.monthlyQuota, planInfo.plan);
  const usage = await getUsage(shop, null);

  const [completed, ordered, recent] = await Promise.all([
    prisma.generation.count({ where: { shop, status: "done" } }),
    prisma.generation.count({ where: { shop, orderId: { not: null } } }),
    prisma.generation.findMany({
      where: { shop, status: "done" },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: {
        id: true,
        prompt: true,
        presetName: true,
        productTitle: true,
        createdAt: true,
        orderName: true,
        addedToCart: true,
      },
    }),
  ]);

  return {
    shop,
    enabled: settings.enabled,
    presetsCount: settings.presets.length,
    planName: PLANS[planInfo.plan].name,
    quota,
    monthCount: usage.monthCount,
    completed,
    ordered,
    recent: recent.map((design) => ({
      id: design.id,
      title: design.productTitle || "Product",
      prompt: design.prompt,
      presetName: design.presetName,
      orderName: design.orderName,
      addedToCart: design.addedToCart,
      createdAt: design.createdAt.toISOString(),
      imageUrl: `https://${shop}/apps/ai-customizer/image/${design.id}`,
    })),
  };
};

export default function DashboardPage() {
  const data = useLoaderData<typeof loader>();
  const themeEditorUrl = `https://${data.shop}/admin/themes/current/editor`;
  const remaining = Math.max(0, data.quota - data.monthCount);

  return (
    <s-page heading="AI Product Customizer">
      <s-button slot="primary-action" href={themeEditorUrl} target="_top">
        Open theme editor
      </s-button>

      {!data.enabled && (
        <s-banner tone="warning" heading="AI customization is turned off">
          <s-paragraph>
            The customizer is hidden on your storefront. Turn it back on in{" "}
            <s-link href="/app/settings">Settings</s-link>.
          </s-paragraph>
        </s-banner>
      )}

      <s-section heading="This month">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            {data.monthCount} of {data.quota} AI designs used ({remaining} remaining) on the{" "}
            {data.planName} plan. {data.completed} designs created in total, {data.ordered} bought in
            an order.
          </s-paragraph>
          <s-progress
            value={Math.min(data.monthCount, data.quota)}
            max={data.quota}
            accessibilityLabel="Monthly AI design usage"
          />
          <s-stack direction="inline" gap="base">
            <s-badge tone="info">{data.presetsCount} style presets</s-badge>
            <s-badge tone={data.enabled ? "success" : "warning"}>
              {data.enabled ? "Storefront widget on" : "Storefront widget off"}
            </s-badge>
          </s-stack>
        </s-stack>
      </s-section>

      <s-section heading="Get set up">
        <s-unordered-list>
          <s-list-item>
            Add the <b>AI Product Customizer</b> app block to your product and cart templates in the{" "}
            <s-link href={themeEditorUrl} target="_top">
              theme editor
            </s-link>{" "}
            (Online Store → Themes → Customize → Products / Cart → Add block → Apps).
          </s-list-item>
          <s-list-item>
            The <b>checkout</b> surface ships as a checkout UI extension: enable it under Settings →
            Checkout → Customize once the app is deployed.
          </s-list-item>
          <s-list-item>
            Tune the prompt template, style presets and limits in{" "}
            <s-link href="/app/settings">Settings</s-link>.
          </s-list-item>
        </s-unordered-list>
      </s-section>

      <s-section heading="Recent designs">
        {data.recent.length === 0 ? (
          <s-paragraph>
            No designs yet. Open a product on your storefront and try the customizer to see designs
            appear here.
          </s-paragraph>
        ) : (
          <s-stack direction="inline" gap="base">
            {data.recent.map((design) => (
              <s-box
                key={design.id}
                padding="base"
                borderWidth="base"
                borderRadius="base"
              >
                <s-stack direction="block" gap="base">
                  <img
                    src={design.imageUrl}
                    alt={`AI design for ${design.title}`}
                    width={168}
                    height={168}
                    style={{ borderRadius: 8, objectFit: "cover", width: 168, height: 168 }}
                  />
                  <div style={{ fontWeight: 600 }}>{design.title}</div>
                  <div style={{ fontSize: 12, opacity: 0.75 }}>
                    {design.presetName ? `${design.presetName} · ` : ""}
                    {design.prompt || "Preset only"}
                  </div>
                  {design.orderName ? (
                    <s-badge tone="success">Ordered · {design.orderName}</s-badge>
                  ) : design.addedToCart ? (
                    <s-badge tone="info">Added to cart</s-badge>
                  ) : (
                    <s-badge tone="neutral">Preview only</s-badge>
                  )}
                </s-stack>
              </s-box>
            ))}
          </s-stack>
        )}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
