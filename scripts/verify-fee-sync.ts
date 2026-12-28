// Live check: write the product fee metafield through the Admin API and read it back.
// NOTE: the raw fetch shim mirrors Shopify's admin.graphql() by stripping the leading
// "#graphql" codegen comment — the Admin API rejects queries that start with it.
import { PrismaClient } from "@prisma/client";
import { syncFeeMetafield } from "../app/lib/fees.server";

const prisma = new PrismaClient();
const SHOP = "superbthemes232.myshopify.com";
const PRODUCT = "10315537809572";

const session = await prisma.session.findFirst({ where: { shop: SHOP, isOnline: false }, orderBy: { expires: "desc" } });
if (!session?.accessToken) {
  console.log("NO_SESSION");
  process.exit(1);
}
console.log("session scope has write_products:", session.scope?.includes("write_products"));

const admin = {
  graphql: async (query: string, options?: { variables?: Record<string, unknown> }) =>
    fetch(`https://${SHOP}/admin/api/2026-10/graphql.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": session.accessToken as string },
      body: JSON.stringify({
        query: query.replace(/^\s*#graphql\s*/, ""),
        variables: options?.variables ?? {},
      }),
    }),
};

const READ = `query Fee($id: ID!) { product(id: $id) { metafield(namespace: "$app", key: "fee_cents") { value type } } }`;
const read = async () => {
  const res = await admin.graphql(READ, { variables: { id: `gid://shopify/Product/${PRODUCT}` } });
  const payload = (await res.json()) as any;
  return payload.data?.product?.metafield ?? null;
};

await syncFeeMetafield(admin as any, PRODUCT, 500);
const after500 = await read();
console.log("after set 500:", JSON.stringify(after500));

await syncFeeMetafield(admin as any, PRODUCT, 0);
const after0 = await read();
console.log("after set 0:", JSON.stringify(after0));

console.log(
  after500?.value === "500" && after0?.value === "0"
    ? "OK metafield sync round-trip"
    : "FAILED metafield sync round-trip",
);

await prisma.$disconnect();
