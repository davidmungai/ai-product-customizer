import { Fragment, useRef, useState } from "react";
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

interface DesignRow {
  id: string;
  imageUrl: string | null;
  status: string;
  prompt: string;
  presetName: string | null;
  surface: string;
  createdAt: string;
  addedToCart: boolean;
  orderName: string | null;
  orderNumber: string | null;
}

interface ProductGroup {
  productId: string;
  productTitle: string;
  /** Total generations for this product: the "Customizations made" count. */
  count: number;
  designs: DesignRow[];
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const rows = await prisma.generation.findMany({
    where: { shop },
    orderBy: { createdAt: "desc" },
    take: 500,
    select: {
      id: true,
      productId: true,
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

  // Group by product, newest generation first inside each group.
  const byProduct = new Map<string, ProductGroup>();
  for (const row of rows) {
    const key = row.productId || `unknown:${row.productTitle || "product"}`;
    let group = byProduct.get(key);
    if (!group) {
      group = {
        productId: row.productId || key,
        productTitle: row.productTitle || "Product",
        count: 0,
        designs: [],
      };
      byProduct.set(key, group);
    }
    group.count += 1;
    if (row.productTitle && group.productTitle === "Product") group.productTitle = row.productTitle;
    group.designs.push({
      id: row.id,
      imageUrl: row.status === "done" ? `https://${shop}/apps/ai-customizer/image/${row.id}` : null,
      status: row.status,
      prompt: row.prompt,
      presetName: row.presetName,
      surface: SURFACE_LABEL[row.surface] || row.surface,
      createdAt: row.createdAt.toISOString(),
      addedToCart: row.addedToCart,
      orderName: row.orderName,
      orderNumber: row.orderId ? row.orderId.split("/").pop() ?? null : null,
    });
  }

  const products = Array.from(byProduct.values()).sort(
    (a, b) => Date.parse(b.designs[0].createdAt) - Date.parse(a.designs[0].createdAt),
  );

  return { shop, products };
};

function StatusBadge({ design, shop }: { design: DesignRow; shop: string }) {
  if (design.orderName && design.orderNumber) {
    return (
      <s-link href={`https://${shop}/admin/orders/${design.orderNumber}`} target="_top">
        <s-badge tone="success">Ordered · {design.orderName}</s-badge>
      </s-link>
    );
  }
  if (design.addedToCart) return <s-badge tone="info">Added to cart</s-badge>;
  if (design.status === "failed") return <s-badge tone="critical">Failed</s-badge>;
  return <s-badge tone="neutral">Preview only</s-badge>;
}

const CAROUSEL_CARD_WIDTH = 232;

function DesignCarousel({ designs, shop }: { designs: DesignRow[]; shop: string }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);

  const scrollToIndex = (next: number) => {
    const el = trackRef.current;
    if (!el) return;
    const clamped = Math.min(designs.length - 1, Math.max(0, next));
    el.scrollTo({ left: clamped * CAROUSEL_CARD_WIDTH, behavior: "smooth" });
    setIndex(clamped);
  };

  const navButton: React.CSSProperties = {
    flexShrink: 0,
    width: 32,
    height: 32,
    borderRadius: "50%",
    border: "1px solid var(--p-color-border, #d4d4d4)",
    background: "var(--p-color-bg-surface, #fff)",
    fontSize: 18,
    lineHeight: 1,
  };

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0 12px" }}>
      <button
        type="button"
        aria-label="Previous customization"
        disabled={index <= 0}
        onClick={() => scrollToIndex(index - 1)}
        style={{
          ...navButton,
          cursor: index <= 0 ? "default" : "pointer",
          opacity: index <= 0 ? 0.4 : 1,
        }}
      >
        ‹
      </button>
      <div
        ref={trackRef}
        style={{
          display: "flex",
          gap: 12,
          overflowX: "auto",
          scrollSnapType: "x mandatory",
          scrollbarWidth: "thin",
          flex: 1,
        }}
      >
        {designs.map((design) => (
          <div
            key={design.id}
            style={{
              flex: "0 0 220px",
              scrollSnapAlign: "start",
              border: "1px solid var(--p-color-border, #e1e3e5)",
              borderRadius: 10,
              padding: 10,
              background: "var(--p-color-bg-surface, #fff)",
            }}
          >
            {design.imageUrl ? (
              <img
                src={design.imageUrl}
                alt={`AI design for ${design.presetName || design.prompt || "product"}`}
                style={{
                  display: "block",
                  width: "100%",
                  height: 140,
                  objectFit: "cover",
                  borderRadius: 8,
                }}
              />
            ) : (
              <div
                style={{
                  height: 140,
                  borderRadius: 8,
                  background: "var(--p-color-bg-surface-secondary, #f1f1f1)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 12,
                }}
              >
                {design.status}
              </div>
            )}
            <div style={{ fontWeight: 600, marginTop: 8 }}>
              {design.presetName || "Custom design"}
            </div>
            <div style={{ fontSize: 12, opacity: 0.8, overflowWrap: "anywhere" }}>
              {design.prompt || "(style preset only)"}
            </div>
            <div style={{ fontSize: 11, opacity: 0.6, marginTop: 4 }}>
              {new Date(design.createdAt).toLocaleString()} · {design.surface}
            </div>
            <div style={{ marginTop: 6 }}>
              <StatusBadge design={design} shop={shop} />
            </div>
          </div>
        ))}
      </div>
      <button
        type="button"
        aria-label="Next customization"
        disabled={index >= designs.length - 1}
        onClick={() => scrollToIndex(index + 1)}
        style={{
          ...navButton,
          cursor: index >= designs.length - 1 ? "default" : "pointer",
          opacity: index >= designs.length - 1 ? 0.4 : 1,
        }}
      >
        ›
      </button>
    </div>
  );
}

export default function DesignsPage() {
  const { shop, products } = useLoaderData<typeof loader>();
  const [open, setOpen] = useState<string | null>(null);

  const th: React.CSSProperties = {
    textAlign: "left",
    padding: "10px 12px",
    fontSize: 12,
    fontWeight: 600,
    textTransform: "uppercase",
    letterSpacing: 0.4,
    opacity: 0.7,
    borderBottom: "1px solid var(--p-color-border, #e1e3e5)",
  };
  const td: React.CSSProperties = {
    padding: "12px",
    borderBottom: "1px solid var(--p-color-border, #e1e3e5)",
    verticalAlign: "middle",
  };

  return (
    <s-page heading="Designs">
      <s-section heading="Customizations by product">
        {products.length === 0 ? (
          <s-paragraph>
            No designs yet. Once a shopper customizes a product on your storefront, it appears here
            under its product.
          </s-paragraph>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={th}>Product</th>
                <th style={{ ...th, width: 220 }}>Customizations made</th>
                <th style={{ ...th, width: 48 }} aria-label="Expand row" />
              </tr>
            </thead>
            <tbody>
              {products.map((product) => {
                const expanded = open === product.productId;
                return (
                  <Fragment key={product.productId}>
                    <tr
                      style={{ cursor: "pointer" }}
                      onClick={() => setOpen(expanded ? null : product.productId)}
                    >
                      <td style={{ ...td, fontWeight: 600 }}>{product.productTitle}</td>
                      <td style={td}>{product.count}</td>
                      <td style={{ ...td, textAlign: "center", opacity: 0.7 }}>
                        {expanded ? "▴" : "▾"}
                      </td>
                    </tr>
                    {expanded && (
                      <tr>
                        <td colSpan={3} style={{ padding: "0 12px 4px" }}>
                          <DesignCarousel designs={product.designs} shop={shop} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </s-section>
    </s-page>
  );
}
