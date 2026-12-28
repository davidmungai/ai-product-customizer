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

// seed: rule on PRODUCT -> only "studio" style, no free-text, fee 500 cents
await prisma.productRule.upsert({
  where: { shop_productId: { shop: SHOP, productId: PRODUCT } },
  create: { shop: SHOP, productId: PRODUCT, enabled: true, allowFreeform: false, allowedPresets: JSON.stringify(["studio"]), surchargeCents: 500 },
  update: { enabled: true, allowFreeform: false, allowedPresets: JSON.stringify(["studio"]), surchargeCents: 500 },
});

// 1) config without productId -> shop defaults (all presets, freeform, no fee)
let r = await getJson(signedUrl("/config"));
check("config (no product): all presets, freeform on, no fee",
  r.status === 200 && r.body.presets.length === 6 && r.body.allowFreeform === true && r.body.surcharge.cents === 0,
  `status=${r.status} presets=${r.body?.presets?.length} freeform=${r.body?.allowFreeform} fee=${r.body?.surcharge?.cents}`);

// 2) config with productId -> rule applied
r = await getJson(signedUrl("/config", { productId: PRODUCT }));
check("config (productId): filtered presets, freeform off, fee 500 + currency",
  r.status === 200 && r.body.presets.length === 1 && r.body.presets[0].id === "studio" && r.body.allowFreeform === false && r.body.surcharge.cents === 500 && Boolean(r.body.surcharge.currency),
  `status=${r.status} presets=${(r.body?.presets || []).map((p) => p.id).join(",")} freeform=${r.body?.allowFreeform} fee=${r.body?.surcharge?.cents} cur=${r.body?.surcharge?.currency}`);

// 3) generate with a non-allowed preset -> 422 INVALID_PRESET
r = await postJson(signedUrl("/generate"), { productId: PRODUCT, prompt: "", presetId: "luxury", surface: "product" });
check("generate: disallowed style -> 422 INVALID_PRESET", r.status === 422 && r.body?.error?.code === "INVALID_PRESET", `status=${r.status} code=${r.body?.error?.code}`);

// 4) generate with freeform prompt only (freeform off) -> 400 INVALID_INPUT
r = await postJson(signedUrl("/generate"), { productId: PRODUCT, prompt: "make it blue", surface: "product" });
check("generate: freeform blocked -> 400 INVALID_INPUT", r.status === 400 && r.body?.error?.code === "INVALID_INPUT", `status=${r.status} code=${r.body?.error?.code}`);

// 5) disabled rule -> 403 DISABLED
await prisma.productRule.update({ where: { shop_productId: { shop: SHOP, productId: PRODUCT } }, data: { enabled: false } });
r = await getJson(signedUrl("/config", { productId: PRODUCT }));
check("config: disabled product -> enabled=false", r.status === 200 && r.body.enabled === false, `enabled=${r.body?.enabled}`);
r = await postJson(signedUrl("/generate"), { productId: PRODUCT, presetId: "studio", surface: "product" });
check("generate: disabled product -> 403 DISABLED", r.status === 403 && r.body?.error?.code === "DISABLED", `status=${r.status} code=${r.body?.error?.code}`);

// 6) allowed preset (studio) passes validation -> live AI call 200
await prisma.productRule.update({ where: { shop_productId: { shop: SHOP, productId: PRODUCT } }, data: { enabled: true } });
r = await postJson(signedUrl("/generate"), { productId: PRODUCT, presetId: "studio", surface: "product", productTitle: "Red Snowboard" });
check("generate: allowed style succeeds (live AI, surchargeCents returned)", r.status === 200 && Boolean(r.body?.generationId) && r.body?.surchargeCents === 500, `status=${r.status} gen=${r.body?.generationId || r.body?.error?.code} fee=${r.body?.surchargeCents}`);

// cleanup
await prisma.productRule.deleteMany({ where: { shop: SHOP, productId: PRODUCT } });
console.log(`\n${pass}/${pass + fail} checks passed`);
process.exit(fail ? 1 : 0);
