#!/usr/bin/env node
/**
 * Production smoke test for the hosted AI Product Customizer app.
 *
 * Hits the app proxy endpoints on the production host with real app-proxy
 * signatures (HMAC-SHA256 of the sorted "k=v" pairs, joined with no separator).
 *
 * Usage:
 *   node --env-file=.env scripts/smoke-prod.mjs            # config + validation checks
 *   node --env-file=.env scripts/smoke-prod.mjs --live     # also runs one real generation
 *
 * Env: SHOPIFY_API_SECRET (required)
 *      SMOKE_PROD_BASE   default https://customizer.chekikeja.com
 *      SMOKE_SHOP        default superbthemes232.myshopify.com
 *      SMOKE_PRODUCT     default 15796384989348 (Custom Court Sneaker, has customizations)
 */
import { createHmac } from "node:crypto";
import dns from "node:dns";

const BASE = process.env.SMOKE_PROD_BASE || "https://customizer.chekikeja.com";

// Optional: pin the hostname to an IP (for machines whose resolver still has a stale cache).
if (process.env.SMOKE_PROD_IP) {
  const host = new URL(BASE).hostname;
  const ip = process.env.SMOKE_PROD_IP;
  const original = dns.lookup.bind(dns);
  dns.lookup = (hostname, options, callback) => {
    if (typeof options === "function") {
      callback = options;
      options = {};
    }
    if (hostname === host) {
      if (options && options.all) return callback(null, [{ address: ip, family: 4 }]);
      return callback(null, ip, 4);
    }
    return original(hostname, options, callback);
  };
}

const SECRET = process.env.SHOPIFY_API_SECRET;
const SHOP = process.env.SMOKE_SHOP || "superbthemes232.myshopify.com";
const PRODUCT = process.env.SMOKE_PRODUCT || "15796384989348";
const PROXY_PATH = "/apps/ai-customizer";
const LIVE = process.argv.includes("--live");

if (!SECRET) {
  console.error("SHOPIFY_API_SECRET is required (run with: node --env-file=.env scripts/smoke-prod.mjs)");
  process.exit(1);
}

const results = [];
function check(name, condition, detail = "") {
  const pass = Boolean(condition);
  results.push({ name, pass });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  -- " + detail : ""}`);
  return pass;
}

function signedUrl(subpath, extra = {}) {
  const params = {
    shop: SHOP,
    path_prefix: PROXY_PATH,
    timestamp: String(Math.floor(Date.now() / 1000)),
    ...extra,
  };
  const message = Object.entries(params)
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join("");
  params.signature = createHmac("sha256", SECRET).update(message).digest("hex");
  return `${BASE}${PROXY_PATH}${subpath}?${new URLSearchParams(params).toString()}`;
}

async function getJson(subpath, extra = {}) {
  const response = await fetch(signedUrl(subpath, extra));
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* non-JSON (images) */
  }
  return { status: response.status, body, text };
}

async function postJson(subpath, payload) {
  const response = await fetch(signedUrl(subpath), {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=UTF-8" },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* empty 204 */
  }
  return { status: response.status, body, text };
}

console.log(`Production smoke test → ${BASE} (shop ${SHOP})\n`);

// 1) Config without a product (global settings)
const base = await getJson("/config");
check(
  "config: 200 and enabled",
  base.status === 200 && base.body?.enabled === true,
  `status=${base.status} enabled=${base.body?.enabled}`,
);

// 2) Config for the demo product (customizations with fees)
const cfg = await getJson("/config", { productId: PRODUCT });
const customizations = cfg.body?.customizations || [];
check(
  "config: product customizations returned",
  cfg.status === 200 && Array.isArray(customizations) && customizations.length > 0,
  `status=${cfg.status} customizations=${customizations.map((c) => c.type).join(",")}`,
);
check(
  "config: options carry their choices, no prompt leak",
  customizations.every((c) => c.description !== undefined && (c.inputMode !== "options" || Array.isArray(c.choices))) &&
    !JSON.stringify(cfg.body).includes("{{prompt}}"),
  JSON.stringify(customizations.map((c) => ({ type: c.type, mode: c.inputMode, choices: c.choices?.length, fee: c.feeCents }))).slice(0, 200),
);

// 3) Validation: no values → 422 because this product has required customizations
const empty = await postJson("/generate", { productId: PRODUCT, prompt: "", surface: "product" });
check(
  "generate: missing required customizations → 422 INVALID_CUSTOMIZATION",
  empty.status === 422 && empty.body?.error?.code === "INVALID_CUSTOMIZATION" && /required/i.test(empty.body?.error?.message || ""),
  `status=${empty.status} code=${empty.body?.error?.code} msg=${empty.body?.error?.message}`,
);

// 4) Validation: unknown customization id → 422
const unknown = await postJson("/generate", {
  productId: PRODUCT,
  customizations: [{ customizationId: "does-not-exist", value: "x" }],
  surface: "product",
});
check(
  "generate: unknown customization → 422 INVALID_CUSTOMIZATION",
  unknown.status === 422 && unknown.body?.error?.code === "INVALID_CUSTOMIZATION",
  `status=${unknown.status} code=${unknown.body?.error?.code} msg=${unknown.body?.error?.message}`,
);

// 5) Image endpoint: unknown id → 404
const badImage = await fetch(signedUrl("/image/does-not-exist"));
check("image: unknown id → 404", badImage.status === 404, `status=${badImage.status}`);

if (LIVE) {
  // 6) Real generation with the first allowed value of every customization
  const selection = customizations.map((c) => ({
    customizationId: c.id,
    value: c.inputMode === "options" ? c.choices[0] : "SMOKE",
  }));
  const t0 = Date.now();
  const gen = await postJson("/generate", {
    productId: PRODUCT,
    prompt: "",
    customizations: selection,
    surface: "product",
  });
  check(
    "generate (live): 200 with design",
    gen.status === 200 && Boolean(gen.body?.generationId) && Boolean(gen.body?.imageUrl),
    `status=${gen.status} code=${gen.body?.error?.code ?? "-"} ${Date.now() - t0}ms`,
  );
  if (gen.status === 200) {
    check(
      "generate (live): customizations echoed + fees priced server-side",
      Array.isArray(gen.body.customizations) && gen.body.customizations.length === selection.length &&
        gen.body.totalFeeCents === customizations.reduce((s, c) => s + c.feeCents, 0),
      `totalFeeCents=${gen.body.totalFeeCents} opts=${(gen.body.optsAttribute || "").slice(0, 60)}`,
    );
    const img = await fetch(signedUrl(`/image/${gen.body.generationId}`));
    const buf = Buffer.from(await img.arrayBuffer());
    check(
      "image: generated design served",
      img.status === 200 && (img.headers.get("content-type") || "").startsWith("image/") && buf.length > 1000,
      `status=${img.status} type=${img.headers.get("content-type")} bytes=${buf.length}`,
    );
    const added = await postJson("/added", { generationId: gen.body.generationId });
    check("added: ping accepted", added.status === 204 || added.status === 200, `status=${added.status}`);
  }
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed${LIVE ? "" : " (rerun with --live for a real generation)"}`);
process.exit(failed.length ? 1 : 0);
