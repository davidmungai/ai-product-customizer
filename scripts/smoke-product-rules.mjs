import { createHmac } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const BASE = process.env.SMOKE_BASE_URL || "http://localhost:3100";
const SECRET = process.env.SHOPIFY_API_SECRET || "";
const SHOP = "aic-test-store.myshopify.com";
const PROXY = "/apps/ai-customizer";
const PRODUCT = "10315537809572";

let pass = 0;
let fail = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  -- " + detail : ""}`);
  ok ? pass++ : fail++;
}

function signedUrl(subpath, extra = {}) {
  const params = {
    shop: SHOP,
    path_prefix: PROXY,
    timestamp: String(Math.floor(Date.now() / 1000)),
    ...extra,
  };
  const message = Object.entries(params)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("");
  params.signature = createHmac("sha256", SECRET).update(message).digest("hex");
  return `${BASE}${PROXY}${subpath}?${new URLSearchParams(params).toString()}`;
}

async function getJson(url) {
  const r = await fetch(url);
  let b = null;
  try { b = await r.json(); } catch {}
  return { status: r.status, body: b };
}
async function postJson(url, payload) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=UTF-8", Accept: "application/json" },
    body: JSON.stringify(payload),
  });
  let b = null;
  try { b = await r.json(); } catch {}
  return { status: r.status, body: b };
}

// seed: rule on PRODUCT -> no free-text, fee 500 cents
await prisma.productRule.upsert({
  where: { shop_productId: { shop: SHOP, productId: PRODUCT } },
  create: { shop: SHOP, productId: PRODUCT, enabled: true, allowFreeform: false, surchargeCents: 500 },
  update: { enabled: true, allowFreeform: false, surchargeCents: 500 },
});

// 1) config without productId -> shop defaults (freeform, no fee)
let r = await getJson(signedUrl("/config"));
check(
  "config (no product): freeform on, no fee, customizations array present",
  r.status === 200 && r.body.allowFreeform === true && r.body.surcharge.cents === 0 && Array.isArray(r.body.customizations),
  `status=${r.status} freeform=${r.body?.allowFreeform} fee=${r.body?.surcharge?.cents}`,
);

// 2) config with productId -> rule applied
r = await getJson(signedUrl("/config", { productId: PRODUCT }));
check(
  "config (productId): freeform off, fee 500 + currency",
  r.status === 200 && r.body.allowFreeform === false && r.body.surcharge.cents === 500 && Boolean(r.body.surcharge.currency),
  `status=${r.status} freeform=${r.body?.allowFreeform} fee=${r.body?.surcharge?.cents} cur=${r.body?.surcharge?.currency}`,
);

// 3) generate with freeform prompt only (freeform off) -> 400 INVALID_INPUT
r = await postJson(signedUrl("/generate"), { productId: PRODUCT, prompt: "make it blue", surface: "product" });
check(
  "generate: freeform blocked -> 400 INVALID_INPUT",
  r.status === 400 && r.body?.error?.code === "INVALID_INPUT",
  `status=${r.status} code=${r.body?.error?.code}`,
);

// 4) disabled rule -> 403 DISABLED
await prisma.productRule.update({ where: { shop_productId: { shop: SHOP, productId: PRODUCT } }, data: { enabled: false } });
r = await getJson(signedUrl("/config", { productId: PRODUCT }));
check("config: disabled product -> enabled=false", r.status === 200 && r.body.enabled === false, `enabled=${r.body?.enabled}`);
r = await postJson(signedUrl("/generate"), { productId: PRODUCT, prompt: "make it blue", surface: "product" });
check(
  "generate: disabled product -> 403 DISABLED",
  r.status === 403 && r.body?.error?.code === "DISABLED",
  `status=${r.status} code=${r.body?.error?.code}`,
);

// 5) freeform allowed -> passes input validation (the fake test shop has no real image,
//    so the request stops at the image lookup with PRODUCT_NOT_FOUND instead of 400)
await prisma.productRule.update({ where: { shop_productId: { shop: SHOP, productId: PRODUCT } }, data: { enabled: true, allowFreeform: true } });
r = await postJson(signedUrl("/generate"), { productId: PRODUCT, prompt: "make it blue", surface: "product" });
check(
  "generate: allowed prompt passes validation (stops only at image lookup)",
  r.status === 200 || ["PRODUCT_NOT_FOUND", "PRODUCT_NO_IMAGE"].includes(r.body?.error?.code),
  `status=${r.status} code=${r.body?.error?.code || "OK"}`,
);

// cleanup
await prisma.productRule.deleteMany({ where: { shop: SHOP, productId: PRODUCT } });
console.log(`\n${pass}/${pass + fail} checks passed`);
process.exit(fail ? 1 : 0);
