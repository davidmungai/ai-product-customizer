import { useState } from "react";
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
  /** Total generations for this product. */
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
  sidebar: "#2b2d31",
  embed: "#2b2d31",
  input: "#383a40",
  text: "#dbdee1",
  strong: "#f2f3f5",
  muted: "#949ba4",
  faint: "#80848e",
  link: "#00a8fc",
  blurple: "#5865F2",
  green: "#57F287",
  red: "#ED4245",
  neutral: "#4e5058",
  divider: "#1f2023",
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

const AI_AVATAR: React.CSSProperties = {
  width: 32,
  height: 32,
  borderRadius: "50%",
  background: "linear-gradient(135deg, #5865F2, #EB459E)",
  color: "#fff",
  fontSize: 11,
  fontWeight: 700,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
};

const CHIP: React.CSSProperties = {
  background: DISCORD.embed,
  border: "1px solid #4e5058",
  color: DISCORD.text,
  borderRadius: 4,
  padding: "1px 6px",
  fontSize: 11,
  whiteSpace: "nowrap",
};

function ShopperMessage({ design }: { design: DesignRow }) {
  return (
    <div style={{ display: "flex", gap: 12 }}>
      <span
        style={{
          ...AI_AVATAR,
          background: "#3ba55d",
          fontSize: 13,
        }}
      >
        S
      </span>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ color: DISCORD.strong, fontWeight: 600, fontSize: 14 }}>Shopper</span>
          <time style={{ color: DISCORD.muted, fontSize: 11 }}>
            {formatDiscordTime(design.createdAt)}
          </time>
        </div>
        <div style={{ color: DISCORD.text, fontSize: 14, marginTop: 2, overflowWrap: "anywhere" }}>
          {design.prompt || "Picked a style preset"}
        </div>
        <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
          {design.presetName && <span style={CHIP}>style: {design.presetName}</span>}
          <span style={CHIP}>{design.surface}</span>
        </div>
      </div>
    </div>
  );
}

function AiReply({
  design,
  shop,
  productTitle,
}: {
  design: DesignRow;
  shop: string;
  productTitle: string;
}) {
  const st = designStatus(design, shop);
  return (
    <div style={{ display: "flex", gap: 12 }}>
      <span style={AI_AVATAR}>AI</span>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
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
              lineHeight: 1.4,
            }}
          >
            APP
          </span>
          <time style={{ color: DISCORD.muted, fontSize: 11 }}>
            {formatDiscordTime(design.createdAt)}
          </time>
        </div>

        <article
          style={{
            marginTop: 6,
            background: DISCORD.embed,
            borderLeft: `4px solid ${st.color}`,
            borderRadius: 6,
            padding: "10px 14px 12px 12px",
            color: DISCORD.text,
            maxWidth: 440,
            boxShadow: "0 1px 0 rgba(0,0,0,0.24), 0 0 0 1px rgba(0,0,0,0.18)",
          }}
        >
          <div style={{ color: DISCORD.link, fontWeight: 600, fontSize: 15 }}>
            {productTitle}
            {design.presetName ? ` · ${design.presetName}` : " · Custom design"}
          </div>
          {design.imageUrl ? (
            <img
              src={design.imageUrl}
              alt={`AI design for ${productTitle}`}
              style={{
                display: "block",
                width: "100%",
                height: 200,
                objectFit: "cover",
                borderRadius: 6,
                marginTop: 8,
              }}
            />
          ) : (
            <div
              style={{
                height: 200,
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
              <a
                href={st.href}
                target="_top"
                style={{ color: st.color, fontWeight: 600, textDecoration: "none" }}
              >
                {st.label}
              </a>
            ) : (
              <span>{st.label}</span>
            )}
            <span>•</span>
            <span>{design.surface}</span>
          </footer>
        </article>
      </div>
    </div>
  );
}

export default function DesignsPage() {
  const { shop, products } = useLoaderData<typeof loader>();
  const [activeId, setActiveId] = useState<string | null>(products[0]?.productId ?? null);
  const active = products.find((p) => p.productId === activeId) ?? null;

  return (
    <s-page heading="Designs">
      <s-section heading="Customizations by product">
        {products.length === 0 ? (
          <s-paragraph>
            No designs yet. Once a shopper customizes a product on your storefront, it appears here
            under its product.
          </s-paragraph>
        ) : (
          <div
            style={{
              display: "flex",
              background: DISCORD.panel,
              borderRadius: 10,
              overflow: "hidden",
              minHeight: 520,
              maxHeight: 720,
              fontFamily: DISCORD.font,
              boxShadow: "0 1px 0 rgba(0,0,0,0.24), 0 0 0 1px rgba(0,0,0,0.18)",
            }}
          >
            {/* Left: chat list */}
            <aside
              style={{
                width: 250,
                flexShrink: 0,
                background: DISCORD.sidebar,
                display: "flex",
                flexDirection: "column",
                borderRight: `1px solid ${DISCORD.divider}`,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "12px 14px",
                  borderBottom: `1px solid ${DISCORD.divider}`,
                }}
              >
                <span style={{ ...AI_AVATAR, width: 28, height: 28 }}>AI</span>
                <span style={{ color: DISCORD.strong, fontWeight: 700, fontSize: 14 }}>
                  Customizer chats
                </span>
              </div>
              <div
                style={{
                  padding: "12px 14px 4px",
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: 0.04,
                  textTransform: "uppercase",
                  color: DISCORD.muted,
                }}
              >
                Designs — {products.length}
              </div>
              <div style={{ flex: 1, overflowY: "auto", padding: "0 8px 10px" }}>
                {products.map((product) => {
                  const selected = product.productId === activeId;
                  return (
                    <button
                      key={product.productId}
                      type="button"
                      onClick={() => setActiveId(product.productId)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        width: "100%",
                        textAlign: "left",
                        border: "none",
                        borderRadius: 6,
                        padding: "8px 10px",
                        marginBottom: 2,
                        background: selected ? "#404249" : "transparent",
                        color: selected ? DISCORD.strong : DISCORD.muted,
                        cursor: "pointer",
                        fontSize: 14,
                      }}
                    >
                      <span style={{ color: selected ? DISCORD.strong : DISCORD.faint, fontWeight: 700 }}>
                        #
                      </span>
                      <span
                        style={{
                          flex: 1,
                          minWidth: 0,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          fontWeight: selected ? 600 : 500,
                        }}
                      >
                        {product.productTitle}
                      </span>
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          color: "#fff",
                          background: selected ? DISCORD.blurple : "#4e5058",
                          borderRadius: 10,
                          padding: "1px 6px",
                          flexShrink: 0,
                        }}
                      >
                        {product.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* Right: the conversation */}
            <section
              style={{
                flex: 1,
                minWidth: 0,
                display: "flex",
                flexDirection: "column",
                background: DISCORD.panel,
              }}
            >
              {active ? (
                <>
                  <header
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "12px 16px",
                      borderBottom: `1px solid ${DISCORD.divider}`,
                      flexShrink: 0,
                    }}
                  >
                    <span style={{ color: DISCORD.faint, fontWeight: 700, fontSize: 18 }}>#</span>
                    <span style={{ color: DISCORD.strong, fontWeight: 700, fontSize: 15 }}>
                      {active.productTitle}
                    </span>
                    <span style={{ color: DISCORD.muted, fontSize: 12, marginLeft: 6 }}>
                      {active.count} customization{active.count === 1 ? "" : "s"} · most recent{" "}
                      {formatDiscordTime(active.designs[0].createdAt)}
                    </span>
                  </header>

                  <div
                    style={{
                      flex: 1,
                      overflowY: "auto",
                      padding: "18px 16px 8px",
                      display: "flex",
                      flexDirection: "column",
                      gap: 18,
                    }}
                  >
                    {/* oldest first, like a chat transcript */}
                    {active.designs
                      .slice()
                      .reverse()
                      .map((design) => (
                        <div key={design.id} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                          <ShopperMessage design={design} />
                          <AiReply design={design} shop={shop} productTitle={active.productTitle} />
                        </div>
                      ))}
                  </div>

                  {/* read-only input bar */}
                  <div
                    style={{
                      padding: "0 16px 14px",
                      flexShrink: 0,
                    }}
                  >
                    <div
                      style={{
                        background: DISCORD.input,
                        borderRadius: 8,
                        padding: "10px 14px",
                        color: DISCORD.faint,
                        fontSize: 13,
                      }}
                    >
                      Design log is read-only — shoppers chat with the customizer on your storefront.
                    </div>
                  </div>
                </>
              ) : (
                <div
                  style={{
                    flex: 1,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: DISCORD.muted,
                    fontSize: 13,
                  }}
                >
                  Pick a chat on the left to see its conversation.
                </div>
              )}
            </section>
          </div>
        )}
      </s-section>
    </s-page>
  );
}
