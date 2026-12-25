import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

const SURFACE_LABEL: Record<string, string> = {
  product: "Product page",
  cart: "Cart",
  checkout: "Checkout",
  order: "Order intake",
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const rows = await prisma.generation.findMany({
    where: { shop },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true,
      productTitle: true,
      prompt: true,
      presetName: true,
      surface: true,
      status: true,
      addedToCart: true,
      orderId: true,
      orderName: true,
      createdAt: true,
    },
  });

  return {
    shop,
    designs: rows.map((row) => ({
      id: row.id,
      productTitle: row.productTitle || "Product",
      prompt: row.prompt,
      presetName: row.presetName,
      surface: SURFACE_LABEL[row.surface] || row.surface,
      status: row.status,
      addedToCart: row.addedToCart,
      orderName: row.orderName,
      orderNumber: row.orderId ? row.orderId.split("/").pop() : null,
      createdAt: row.createdAt.toISOString(),
    })),
  };
};

export default function DesignsPage() {
  const { shop, designs } = useLoaderData<typeof loader>();

  return (
    <s-page heading="Designs">
      <s-section heading="Recent AI designs">
        {designs.length === 0 ? (
          <s-paragraph>
            No designs yet. Once a shopper customizes a product on your storefront, their design
            appears here with the order it was bought in.
          </s-paragraph>
        ) : (
          <s-stack direction="block" gap="base">
            {designs.map((design) => (
              <s-box
                key={design.id}
                padding="base"
                borderWidth="base"
                borderRadius="base"
              >
                <s-stack direction="inline" gap="base">
                  {design.status === "done" ? (
                    <img
                      src={`https://${shop}/apps/ai-customizer/image/${design.id}`}
                      alt={`AI design for ${design.productTitle}`}
                      width={72}
                      height={72}
                      style={{ borderRadius: 8, objectFit: "cover", flexShrink: 0 }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 72,
                        height: 72,
                        borderRadius: 8,
                        background: "var(--p-color-bg-surface-secondary, #f1f1f1)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 11,
                        flexShrink: 0,
                      }}
                    >
                      {design.status}
                    </div>
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{design.productTitle}</div>
                    <div>
                      {design.presetName ? `${design.presetName}: ` : ""}
                      {design.prompt || "(style preset only)"}
                    </div>
                    <div style={{ fontSize: 12, opacity: 0.7 }}>
                      {new Date(design.createdAt).toLocaleString()} · {design.surface}
                    </div>
                  </div>
                  <div>
                    {design.orderName && design.orderNumber ? (
                      <s-link
                        href={`https://${shop}/admin/orders/${design.orderNumber}`}
                        target="_top"
                      >
                        <s-badge tone="success">Ordered · {design.orderName}</s-badge>
                      </s-link>
                    ) : design.addedToCart ? (
                      <s-badge tone="info">Added to cart</s-badge>
                    ) : design.status === "failed" ? (
                      <s-badge tone="critical">Failed</s-badge>
                    ) : (
                      <s-badge tone="neutral">Preview only</s-badge>
                    )}
                  </div>
                </s-stack>
              </s-box>
            ))}
          </s-stack>
        )}
      </s-section>
    </s-page>
  );
}
