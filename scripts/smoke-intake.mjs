#!/usr/bin/env node
/**
 * End-to-end smoke test for the order-intake (post-order customization) flow.
 *
 * Runs against a local dev server with test credentials and
 * AI_CUSTOMIZER_DEV_INTAKE_ALL=1 (so product-tag eligibility does not need the
 * Admin API). Covers:
 *   - orders/create webhook creates one intake per undesignated custom line
 *   - designed lines (_ai_gen property) are excluded and duplicates are ignored
 *   - the buyer intake page renders (and 404s on bad tokens)
 *   - a live design generation tied to the order line (surface=order)
 *   - approval stores the design, is idempotent, and flips the page state
 *   - expired links and invalid designs are rejected
 * Shopify Admin sync calls (holds, tags, metafields) are best-effort and are
 * skipped here because the test store has no real Admin credentials.
 */
import { createHash, createHmac, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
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
  await prisma.orderIntake.deleteMany({ where: { shop: SHOP } });
  await prisma.generation.deleteMany({ where: { shop: SHOP } });
  await prisma.shopSettings.upsert({
    where: { shop: SHOP },
    update: {
      enabled: true,
      presets: "",
      maxPromptLength: 280,
      hourlyLimit: 20,
      monthlyQuota: 30,
      intakeEnabled: true,
      intakeTag: "custom-order",
      intakeDeadlineHours: 72,
      intakeHoldFulfillment: true,
    },
    create: {
      shop: SHOP,
      intakeEnabled: true,
      intakeTag: "custom-order",
      intakeDeadlineHours: 72,
      intakeHoldFulfillment: true,
    },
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
      scope: "read_products,write_products,read_orders,write_orders",
    },
  });
}

async function sendOrderWebhook(order) {
  const body = JSON.stringify(order);
  const hmac = createHmac("sha256", SECRET).update(body, "utf8").digest("base64");
  const response = await fetch(`${BASE}/webhooks/orders/create`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Topic": "orders/create",
      "X-Shopify-Shop-Domain": SHOP,
      "X-Shopify-Hmac-Sha256": hmac,
      "X-Shopify-Api-Version": "2026-10",
      "X-Shopify-Webhook-Id": randomUUID(),
    },
    body,
  });
  return response.status;
}

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=UTF-8", Accept: "application/json" },
    body: JSON.stringify(payload),
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

async function main() {
  console.log(`Order-intake smoke test against ${BASE} (shop ${SHOP})`);
  const up = await waitForServer();
  if (!up) {
    console.error("Server did not become ready in time");
    process.exit(2);
  }
  await mkdir(ARTIFACT_DIR, { recursive: true });
  await resetShopData();

  // --- 1. Order webhook creates an intake for the custom line only -----------
  const order = {
    id: 777000111,
    name: "#2001",
    admin_graphql_api_id: "gid://shopify/Order/777000111",
    email: "buyer@example.com",
    line_items: [
      {
        id: 501001,
        variant_id: 9001001,
        product_id: 424242,
        title: "Engraved Camp Mug",
        variant_title: "Matte Black",
        quantity: 1,
        requires_shipping: true,
        gift_card: false,
        properties: [],
      },
      {
        id: 501002,
        variant_id: 9001002,
        product_id: 424243,
        title: "Already Designed Tee",
        quantity: 1,
        requires_shipping: true,
        properties: [{ name: "_ai_gen", value: "generationexistsalready" }],
      },
    ],
  };
  const webhookStatus = await sendOrderWebhook(order);
  const intakeRows = await prisma.orderIntake.findMany({
    where: { shop: SHOP, orderId: order.admin_graphql_api_id },
  });
  const intake = intakeRows[0];
  check(
    "webhook: creates one intake for the undesignated custom line",
    webhookStatus === 200 && intakeRows.length === 1 && intakeRows[0].lineItemId === "501001",
    `status=${webhookStatus} intakes=${intakeRows.length} line=${intakeRows[0]?.lineItemId}`,
  );
  check(
    "webhook: already-designed line (_ai_gen) is excluded",
    !intakeRows.some((row) => row.lineItemId === "501002"),
    `lineItems=${intakeRows.map((row) => row.lineItemId).join(",")}`,
  );
  check(
    "intake: awaiting_buyer with token, future expiry and encrypted buyer email",
    intake?.status === "awaiting_buyer" &&
      /^[a-f0-9]{48}$/.test(intake?.token ?? "") &&
      intake?.tokenExpiresAt.getTime() > Date.now() &&
      (intake?.customerEmail ?? "").startsWith("enc:v1:") &&
      !(intake?.customerEmail ?? "").includes("buyer@example.com") &&
      intake?.productTitle === "Engraved Camp Mug",
    `status=${intake?.status} emailEncrypted=${(intake?.customerEmail ?? "").startsWith("enc:v1:")} expires=${intake?.tokenExpiresAt?.toISOString()}`,
  );

  // --- 2. Duplicate webhook delivery is idempotent ----------------------------
  const duplicateStatus = await sendOrderWebhook(order);
  const countAfterDuplicate = await prisma.orderIntake.count({
    where: { shop: SHOP, orderId: order.admin_graphql_api_id },
  });
  check(
    "webhook: duplicate delivery does not create a second intake",
    duplicateStatus === 200 && countAfterDuplicate === 1,
    `status=${duplicateStatus} count=${countAfterDuplicate}`,
  );

  if (intake) {
    // --- 3. Intake page ------------------------------------------------------
    const pageResponse = await fetch(signedProxyUrl("/intake", { token: intake.token }));
    const pageHtml = await pageResponse.text();
    check(
      "intake page: renders HTML with product title and embedded token",
      pageResponse.status === 200 &&
        (pageResponse.headers.get("content-type") || "").includes("text/html") &&
        pageHtml.includes("Engraved Camp Mug") &&
        pageHtml.includes(intake.token),
      `status=${pageResponse.status} bytes=${pageHtml.length}`,
    );

    const badTokenResponse = await fetch(signedProxyUrl("/intake", { token: "0".repeat(48) }));
    check(
      "intake page: unknown token -> 404",
      badTokenResponse.status === 404,
      `status=${badTokenResponse.status}`,
    );

    // --- 4. Live design for the order line ------------------------------------
    const gen = await postJson(signedProxyUrl("/generate"), {
      productId: "424242",
      variantId: "9001001",
      prompt: "Add a gold embroidered monogram JM on the left chest",
      presetId: "minimal",
      surface: "order",
      productTitle: "Engraved Camp Mug",
    });
    check(
      "generate: live design for the intake line (surface=order)",
      gen.status === 200 && Boolean(gen.body?.generationId),
      `status=${gen.status} generationId=${gen.body?.generationId} error=${gen.body?.error?.message ?? ""}`,
    );

    if (gen.body?.generationId) {
      const genRow = await prisma.generation.findUnique({ where: { id: gen.body.generationId } });
      check(
        "generate: generation recorded with surface=order",
        genRow?.surface === "order" && genRow?.status === "done",
        `surface=${genRow?.surface} status=${genRow?.status}`,
      );

      // --- 5. Approve ---------------------------------------------------------
      const approve = await postJson(signedProxyUrl("/intake-approve"), {
        token: intake.token,
        generationId: gen.body.generationId,
        prompt: "Add a gold embroidered monogram JM on the left chest",
      });
      const approved = await prisma.orderIntake.findUnique({ where: { id: intake.id } });
      check(
        "approve: intake approved with design, prompt and timestamp stored",
        approve.status === 200 &&
          approve.body?.ok === true &&
          approved?.status === "approved" &&
          approved?.generationId === gen.body.generationId &&
          Boolean(approved?.designFile) &&
          Boolean(approved?.approvedAt) &&
          approved?.prompt === "Add a gold embroidered monogram JM on the left chest",
        `status=${approve.status} intakeStatus=${approved?.status} designFile=${approved?.designFile}`,
      );

      // --- 6. Idempotent approval ---------------------------------------------
      const again = await postJson(signedProxyUrl("/intake-approve"), {
        token: intake.token,
        generationId: gen.body.generationId,
      });
      check(
        "approve: second call is idempotent",
        again.status === 200 && again.body?.alreadyApproved === true,
        `status=${again.status} alreadyApproved=${again.body?.alreadyApproved}`,
      );

      // --- 7. Approved page state ---------------------------------------------
      const approvedHtml = await (
        await fetch(signedProxyUrl("/intake", { token: intake.token }))
      ).text();
      check(
        "intake page: shows the approved state after approval",
        approvedHtml.includes("Design approved"),
        `containsApproved=${approvedHtml.includes("Design approved")}`,
      );
    }

    // --- 8. Expired link rejected ---------------------------------------------
    const expiredToken = "e".repeat(48);
    await prisma.orderIntake.create({
      data: {
        shop: SHOP,
        orderId: "gid://shopify/Order/777000222",
        orderName: "#2002",
        lineItemId: "501003",
        productId: "424242",
        variantId: "9001001",
        productTitle: "Expired Item",
        status: "awaiting_buyer",
        token: expiredToken,
        tokenExpiresAt: new Date(Date.now() - 1000),
      },
    });
    const expiredPage = await fetch(signedProxyUrl("/intake", { token: expiredToken }));
    const expiredHtml = await expiredPage.text();
    const expiredApprove = await postJson(signedProxyUrl("/intake-approve"), {
      token: expiredToken,
      generationId: "anything12345",
    });
    check(
      "expired: page -> 410 and approval rejected with EXPIRED",
      expiredPage.status === 410 &&
        expiredHtml.includes("expired") &&
        expiredApprove.status === 410 &&
        expiredApprove.body?.error?.code === "EXPIRED",
      `pageStatus=${expiredPage.status} approveStatus=${expiredApprove.status} code=${expiredApprove.body?.error?.code}`,
    );

    // --- 9. Invalid design id rejected -----------------------------------------
    const freshToken = "f".repeat(48);
    await prisma.orderIntake.create({
      data: {
        shop: SHOP,
        orderId: "gid://shopify/Order/777000333",
        orderName: "#2003",
        lineItemId: "501004",
        productId: "424242",
        variantId: "9001001",
        productTitle: "Pending Item",
        status: "awaiting_buyer",
        token: freshToken,
        tokenExpiresAt: new Date(Date.now() + 3600_000),
      },
    });
    const badDesign = await postJson(signedProxyUrl("/intake-approve"), {
      token: freshToken,
      generationId: "doesnotexist1234",
    });
    check(
      "approve: unknown generation id -> 400 INVALID_DESIGN",
      badDesign.status === 400 && badDesign.body?.error?.code === "INVALID_DESIGN",
      `status=${badDesign.status} code=${badDesign.body?.error?.code}`,
    );
  }

  // --- Summary -----------------------------------------------------------------
  const failed = results.filter((r) => !r.pass);
  await writeFile(
    path.join(ARTIFACT_DIR, "smoke-intake-results.json"),
    JSON.stringify(
      {
        ranAt: new Date().toISOString(),
        base: BASE,
        passed: results.length - failed.length,
        failed: failed.length,
        results,
      },
      null,
      2,
    ),
  );
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    console.error("FAILED:", failed.map((f) => f.name).join("; "));
    process.exitCode = 1;
  }
  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error("Order-intake smoke test crashed:", error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
