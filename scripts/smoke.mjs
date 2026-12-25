#!/usr/bin/env node
/**
 * End-to-end smoke test for the AI Product Customizer app proxy.
 *
 * Runs against a locally running dev server (vite dev) with test credentials:
 *   SHOPIFY_API_KEY=dev-api-key SHOPIFY_API_SECRET=test-app-secret ...
 *
 * Covers: app proxy signature auth, config endpoint, a real Segmind
 * generation (live API call), image serving, validation, quota + rate limits,
 * disabled flag, "added to cart" ping and the signed orders/create webhook.
 *
 * Usage: node scripts/smoke.mjs   (see scripts/run-smoke.sh for orchestration)
 */
import { createHash, createHmac, randomUUID } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import prismaClientPkg from "@prisma/client";

const { PrismaClient } = prismaClientPkg;
const prisma = new PrismaClient();

const BASE = process.env.SMOKE_BASE_URL || "http://localhost:3100";
const SECRET = process.env.SHOPIFY_API_SECRET || "test-app-secret";
const SHOP = "aic-test-store.myshopify.com";
const PROXY_PATH = "/apps/ai-customizer";
const ARTIFACT_DIR = path.resolve("artifacts");
const PRODUCT_IMAGE =
  process.env.AI_CUSTOMIZER_DEV_PRODUCT_IMAGE ||
  "https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?w=1024&q=80";

const results = [];
function record(name, pass, detail = "") {
  results.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  -- " + detail : ""}`);
}
function check(name, condition, detail = "") {
  record(name, Boolean(condition), detail);
  return Boolean(condition);
}

/** Shopify app-proxy signature: HMAC-SHA256(secret, sorted "k=v" pairs, no separator). */
function signedProxyUrl(subpath, extra = {}) {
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

async function jsonRequest(url, init) {
  const response = await fetch(url, init);
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body, headers: response.headers };
}

async function waitForServer() {
  for (let attempt = 0; attempt < 90; attempt++) {
    try {
      const response = await fetch(`${BASE}/`, { redirect: "manual" });
      if (response.status < 500) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

async function resetShopData() {
  await prisma.generation.deleteMany({ where: { shop: SHOP } });
  await prisma.shopSettings.upsert({
    where: { shop: SHOP },
    update: {
      enabled: true,
      presets: "",
      maxPromptLength: 280,
      hourlyLimit: 5,
      monthlyQuota: 30,
    },
    create: { shop: SHOP },
  });
  await prisma.session.upsert({
    where: { id: `offline_${SHOP}` },
    update: { accessToken: "shpat_smoke_offline_token" },
    create: {
      id: `offline_${SHOP}`,
      shop: SHOP,
      state: "smoke",
      isOnline: false,
      accessToken: "shpat_smoke_offline_token",
      scope: "read_products,write_products,read_orders",
    },
  });
}

async function setSettings(patch) {
  await prisma.shopSettings.update({ where: { shop: SHOP }, data: patch });
}

async function main() {
  console.log(`Smoke test against ${BASE} (shop ${SHOP})`);
  const up = await waitForServer();
  if (!up) {
    console.error("Server did not become ready in time");
    process.exit(2);
  }

  await resetShopData();
  await mkdir(ARTIFACT_DIR, { recursive: true });

  // --- 1. Config endpoint ----------------------------------------------------
  let res = await jsonRequest(signedProxyUrl("/config"));
  check(
    "config: signed request returns 200 and presets",
    res.status === 200 && res.body?.enabled === true && Array.isArray(res.body?.presets) && res.body.presets.length >= 6,
    `status=${res.status} enabled=${res.body?.enabled} presets=${res.body?.presets?.length}`,
  );
  check(
    "config: presets do not leak prompt instructions",
    Array.isArray(res.body?.presets) && res.body.presets.every((preset) => preset.prompt === undefined),
    JSON.stringify(res.body?.presets?.[0] ?? null),
  );
  check(
    "config: CORS header present",
    res.headers.get("access-control-allow-origin") === "*",
    `ACAO=${res.headers.get("access-control-allow-origin")}`,
  );

  // Unsigned request must be rejected.
  const unsigned = await fetch(`${BASE}${PROXY_PATH}/config?shop=${SHOP}`);
  check(
    "config: unsigned request is rejected",
    unsigned.status === 401 || unsigned.status === 403 || unsigned.status === 400,
    `status=${unsigned.status}`,
  );

  // --- 2. Validation -----------------------------------------------------------
  res = await jsonRequest(signedProxyUrl("/generate"), {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=UTF-8" },
    body: JSON.stringify({ productId: "1234567890", prompt: "", surface: "product" }),
  });
  check(
    "generate: empty prompt and no preset -> 400 INVALID_INPUT",
    res.status === 400 && res.body?.error?.code === "INVALID_INPUT",
    `status=${res.status} code=${res.body?.error?.code}`,
  );

  // --- 3. Real generation (live Segmind call) ---------------------------------
  const started = Date.now();
  res = await jsonRequest(signedProxyUrl("/generate"), {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=UTF-8", Accept: "application/json" },
    body: JSON.stringify({
      productId: "1234567890",
      variantId: "9876543210",
      prompt: "Recolor the t-shirt to deep forest green with a small gold embroidered crest on the chest",
      presetId: "studio",
      surface: "product",
      productTitle: "Classic Tee",
    }),
  });
  const elapsed = Date.now() - started;
  const generationId = res.body?.generationId;
  check(
    "generate: live AI call returns generationId + imageUrl",
    res.status === 200 && Boolean(generationId) && String(res.body?.imageUrl || "").startsWith(`${PROXY_PATH}/image/`),
    `status=${res.status} generationId=${generationId} time=${(elapsed / 1000).toFixed(1)}s imageUrl=${res.body?.imageUrl} body=${res.status !== 200 ? JSON.stringify(res.body).slice(0, 300) : ""}`,
  );

  if (generationId) {
    const row = await prisma.generation.findUnique({ where: { id: generationId } });
    check(
      "generate: row persisted as done with composed prompt",
      row?.status === "done" &&
        row?.presetName === "Studio" &&
        row?.finalPrompt.includes("deep forest green") &&
        row?.finalPrompt.includes("Keep the product's shape") &&
        row?.surface === "product" &&
        row?.productTitle === "Classic Tee",
      `status=${row?.status} imageFile=${row?.imageFile} promptChars=${row?.finalPrompt?.length}`,
    );

    // --- 4. Image serving -------------------------------------------------------
    const imageRes = await fetch(signedProxyUrl(`/image/${generationId}`));
    const imageBytes = Buffer.from(await imageRes.arrayBuffer());
    check(
      "image: served through proxy with image content-type",
      imageRes.status === 200 &&
        (imageRes.headers.get("content-type") || "").startsWith("image/") &&
        imageBytes.byteLength > 10_000,
      `status=${imageRes.status} contentType=${imageRes.headers.get("content-type")} bytes=${imageBytes.byteLength}`,
    );
    const ext = (imageRes.headers.get("content-type") || "image/jpeg").includes("png") ? "png" : "jpg";
    await writeFile(path.join(ARTIFACT_DIR, `smoke-design.${ext}`), imageBytes);

    // Unknown image id -> 404.
    const missing = await fetch(signedProxyUrl(`/image/doesnotexist1234`));
    check("image: unknown id -> 404", missing.status === 404, `status=${missing.status}`);

    // --- 5. Added-to-cart ping ----------------------------------------------------
    res = await jsonRequest(signedProxyUrl("/added"), {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ generationId }),
    });
    const afterPing = await prisma.generation.findUnique({ where: { id: generationId } });
    check(
      "added: ping marks generation as added to cart",
      (res.status === 204 || res.status === 200) && afterPing?.addedToCart === true,
      `status=${res.status} addedToCart=${afterPing?.addedToCart}`,
    );

    // --- 6. orders/create webhook (signed) ----------------------------------------
    const orderPayload = JSON.stringify({
      id: 5555555555,
      name: "#1001",
      admin_graphql_api_id: "gid://shopify/Order/5555555555",
      line_items: [
        {
          id: 1111111111,
          title: "Classic Tee",
          properties: [
            { name: "AI Design", value: "Studio: deep forest green" },
            { name: "AI Preview", value: `https://${SHOP}${PROXY_PATH}/image/${generationId}` },
            { name: "_ai_gen", value: generationId },
          ],
        },
      ],
    });
    const webhookHmac = createHmac("sha256", SECRET).update(orderPayload, "utf8").digest("base64");
    const webhookRes = await fetch(`${BASE}/webhooks/orders/create`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Topic": "orders/create",
        "X-Shopify-Shop-Domain": SHOP,
        "X-Shopify-Hmac-Sha256": webhookHmac,
        "X-Shopify-Api-Version": "2026-10",
        "X-Shopify-Webhook-Id": randomUUID(),
      },
      body: orderPayload,
    });
    const afterWebhook = await prisma.generation.findUnique({ where: { id: generationId } });
    check(
      "webhook: signed orders/create links generation to order",
      webhookRes.status === 200 &&
        afterWebhook?.orderName === "#1001" &&
        afterWebhook?.orderId === "gid://shopify/Order/5555555555",
      `status=${webhookRes.status} orderName=${afterWebhook?.orderName} orderId=${afterWebhook?.orderId}`,
    );

    const badWebhookRes = await fetch(`${BASE}/webhooks/orders/create`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Topic": "orders/create",
        "X-Shopify-Shop-Domain": SHOP,
        "X-Shopify-Hmac-Sha256": "aW52YWxpZA==",
        "X-Shopify-Api-Version": "2026-10",
        "X-Shopify-Webhook-Id": randomUUID(),
      },
      body: orderPayload,
    });
    check(
      "webhook: bad HMAC is rejected",
      badWebhookRes.status === 401 || badWebhookRes.status === 403,
      `status=${badWebhookRes.status}`,
    );

    // --- 7. Quota limit (monthly) ---------------------------------------------------
    await setSettings({ monthlyQuota: 1 });
    res = await jsonRequest(signedProxyUrl("/generate"), {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ productId: "1234567890", prompt: "Make it bright red", surface: "product" }),
    });
    check(
      "quota: monthly limit reached -> 429 QUOTA_REACHED",
      res.status === 429 && res.body?.error?.code === "QUOTA_REACHED",
      `status=${res.status} code=${res.body?.error?.code}`,
    );
    await setSettings({ monthlyQuota: 30 });

    // --- 8. Per-visitor hourly rate limit ---------------------------------------------
    await setSettings({ hourlyLimit: 1 });
    const visitorIp = "203.0.113.7";
    const ipHash = createHash("sha256").update(`${visitorIp}:${SECRET}`).digest("hex").slice(0, 32);
    await prisma.generation.create({
      data: {
        shop: SHOP,
        productId: "1234567890",
        prompt: "recent visitor generation",
        finalPrompt: "x",
        sourceImageUrl: PRODUCT_IMAGE,
        status: "done",
        ipHash,
      },
    });
    res = await jsonRequest(signedProxyUrl("/generate"), {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8", "X-Forwarded-For": visitorIp },
      body: JSON.stringify({ productId: "1234567890", prompt: "Make it bright blue", surface: "cart" }),
    });
    check(
      "rate limit: visitor over hourly limit -> 429 RATE_LIMITED",
      res.status === 429 && res.body?.error?.code === "RATE_LIMITED",
      `status=${res.status} code=${res.body?.error?.code}`,
    );
    await setSettings({ hourlyLimit: 5 });

    // --- 9. Disabled flag ---------------------------------------------------------------
    await setSettings({ enabled: false });
    const disabledConfig = await jsonRequest(signedProxyUrl("/config"));
    res = await jsonRequest(signedProxyUrl("/generate"), {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ productId: "1234567890", prompt: "Make it yellow", surface: "checkout" }),
    });
    check(
      "disabled: config reports enabled=false and generate -> 403 DISABLED",
      disabledConfig.body?.enabled === false && res.status === 403 && res.body?.error?.code === "DISABLED",
      `configEnabled=${disabledConfig.body?.enabled} status=${res.status} code=${res.body?.error?.code}`,
    );
    await setSettings({ enabled: true });
  }

  // --- Summary ---------------------------------------------------------------------------
  const failed = results.filter((r) => !r.pass);
  await writeFile(
    path.join(ARTIFACT_DIR, "smoke-results.json"),
    JSON.stringify({ ranAt: new Date().toISOString(), base: BASE, passed: results.length - failed.length, failed: failed.length, results }, null, 2),
  );
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    console.error("FAILED:", failed.map((f) => f.name).join("; "));
    process.exitCode = 1;
  }
  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error("Smoke test crashed:", error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
