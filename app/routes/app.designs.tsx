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

const DISCORD = {
  panel: "#313338",
  embed: "#2b2d31",
  text: "#dbdee1",
  strong: "#f2f3f5",
  muted: "#949ba4",
  link: "#00a8fc",
  blurple: "#5865F2",
  green: "#57F287",
  red: "#ED4245",
  neutral: "#4e5058",
  font: "'gg sans', 'Noto Sans', 'Helvetica Neue', Helvetica, Arial, sans-serif",
};

interface StatusInfo {
  label: string;
  color: string;
  href?: string;
}

function designStatus(design: DesignRow, shop: string): StatusInfo {
  if (design.orderName && design.orderNumber) {
    return {
      label: `Ordered · ${design.orderName}`,
      color: DISCORD.green,
      href: `https://${shop}/admin/orders/${design.orderNumber}`,
    };
  }
  if (design.addedToCart) return { label: "Added to cart", color: DISCORD.blurple };
  if (design.status === "failed") return { label: "Failed", color: DISCORD.red };
  return { label: "Preview only", color: DISCORD.neutral };
}

function formatDiscordTime(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? `Today at ${time}` : `${d.toLocaleDateString()} ${time}`;
}

const CAROUSEL_CARD_WIDTH = 312;

function DesignCarousel({
  designs,
  shop,
  productTitle,
}: {
  designs: DesignRow[];
  shop: string;
  productTitle: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);

  const scrollToIndex = (next: number) => {
    const el = trackRef.current;
    if (!el) return;
    const clamped = Math.min(designs.length - 1, Math.max(0, next));
    el.scrollTo({ left: clamped * CAROUSEL_CARD_WIDTH, behavior: "smooth" });
    setIndex(clamped);
  };

  const arrow = (disabled: boolean): React.CSSProperties => ({
    flexShrink: 0,
    width: 34,
    height: 34,
    borderRadius: "50%",
    border: "none",
    background: DISCORD.neutral,
    color: "#fff",
    fontSize: 18,
    lineHeight: 1,
    cursor: disabled ? "default" : "pointer",
    opacity: disabled ? 0.35 : 1,
  });

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        background: DISCORD.panel,
        borderRadius: 10,
        padding: 12,
        fontFamily: DISCORD.font,
        margin: "4px 0 10px",
      }}
    >
      <button
        type="button"
        aria-label="Previous customization"
        disabled={index <= 0}
        onClick={() => scrollToIndex(index - 1)}
        style={arrow(index <= 0)}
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
        {designs.map((design, i) => {
          const st = designStatus(design, shop);
          return (
            <article
              key={design.id}
              style={{
                flex: "0 0 300px",
                scrollSnapAlign: "start",
                background: DISCORD.embed,
                borderLeft: `4px solid ${st.color}`,
                borderRadius: 6,
                padding: "12px 14px 12px 12px",
                color: DISCORD.text,
                boxShadow: "0 1px 0 rgba(0,0,0,0.24), 0 0 0 1px rgba(0,0,0,0.18)",
              }}
            >
              <header style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: "50%",
                    background: "linear-gradient(135deg, #5865F2, #EB459E)",
                    color: "#fff",
                    fontSize: 10,
                    fontWeight: 700,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  AI
                </span>
                <span style={{ color: DISCORD.strong, fontWeight: 600, fontSize: 14 }}>
                  AI Customizer
                </span>
                <span
                  style={{
                    background: DISCORD.blurple,
                    color: "#fff",
                    fontSize: 10,
                    fontWeight: 700,
                    letterSpacing: 0.2,
                    padding: "1px 4px",
                    borderRadius: 3,
                  }}
                >
                  APP
                </span>
                <time style={{ marginLeft: "auto", color: DISCORD.muted, fontSize: 11 }}>
                  {formatDiscordTime(design.createdAt)}
                </time>
              </header>
              <div style={{ color: DISCORD.link, fontWeight: 600, fontSize: 15, marginTop: 8 }}>
                {productTitle}
                {design.presetName ? ` · ${design.presetName}` : " · Custom design"}
              </div>
              <div style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>
                {design.prompt || "(style preset only)"}
              </div>
              {design.imageUrl ? (
                <img
                  src={design.imageUrl}
                  alt={`AI design for ${design.presetName || design.prompt || "product"}`}
                  style={{
                    display: "block",
                    width: "100%",
                    height: 150,
                    objectFit: "cover",
                    borderRadius: 6,
                    marginTop: 8,
                  }}
                />
              ) : (
                <div
                  style={{
                    height: 150,
                    borderRadius: 6,
                    marginTop: 8,
                    background: "#232428",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 12,
                    color: DISCORD.muted,
                  }}
                >
                  {design.status}
                </div>
              )}
              <footer
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  marginTop: 10,
                  fontSize: 11,
                  color: DISCORD.muted,
                }}
              >
                <span
                  style={{ width: 8, height: 8, borderRadius: "50%", background: st.color, flexShrink: 0 }}
                />
                {st.href ? (
                  <a href={st.href} target="_top" style={{ color: st.color, fontWeight: 600, textDecoration: "none" }}>
                    {st.label}
                  </a>
                ) : (
                  <span>{st.label}</span>
                )}
                <span>•</span>
                <span>{design.surface}</span>
                <span style={{ marginLeft: "auto" }}>
                  {i + 1} / {designs.length}
                </span>
              </footer>
            </article>
          );
        })}
      </div>
      <button
        type="button"
        aria-label="Next customization"
        disabled={index >= designs.length - 1}
        onClick={() => scrollToIndex(index + 1)}
        style={arrow(index >= designs.length - 1)}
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
                          <DesignCarousel
                            designs={product.designs}
                            shop={shop}
                            productTitle={product.productTitle}
                          />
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
