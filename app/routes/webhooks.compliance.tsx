import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { logDataAccess } from "../lib/accesslog.server";
import { purgeShopData } from "../lib/retention.server";
import { deleteImage } from "../lib/storage.server";

/**
 * Mandatory compliance webhooks — one endpoint, dispatched by X-Shopify-Topic
 * (shopify.app.toml: compliance_topics = [...] with a single uri):
 *
 *   customers/data_request — a customer asked the merchant for their data.
 *                            We record the request (no PII); data held is the
 *                            buyer email on intake rows, exportable by the merchant.
 *   customers/redact       — the customer's data must be erased: delete the
 *                            intake rows, designs and images for the listed orders.
 *   shop/redact            — delete everything stored for the shop (48h after uninstall).
 *
 * Invalid HMACs are rejected with 401 by authenticate.webhook().
 * Policy: docs/policies/privacy-policy.md
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);
  console.log(`[ai-customizer] received ${topic} webhook for ${shop}`);

  // The library hands the topic in enum form: CUSTOMERS_DATA_REQUEST,
  // CUSTOMERS_REDACT, SHOP_REDACT. Normalize to the Shopify topic form.
  const normalized = String(topic).toLowerCase().replace("_", "/");

  if (normalized === "customers/data_request") {
    await logDataAccess({
      shop,
      actor: "webhook",
      action: "customers.data_request",
      targetType: "customer",
    });
    return new Response();
  }

  if (normalized === "customers/redact") {
    const data = payload as { orders_to_redact?: Array<number | string> };
    const orderIds = (data.orders_to_redact ?? []).map((id) => `gid://shopify/Order/${id}`);
    if (orderIds.length) {
      const [intakes, generations] = await Promise.all([
        prisma.orderIntake.findMany({
          where: { shop, orderId: { in: orderIds } },
          select: { designFile: true },
        }),
        prisma.generation.findMany({
          where: { shop, orderId: { in: orderIds } },
          select: { imageFile: true },
        }),
      ]);
      const files = [
        ...new Set(
          [...intakes.map((r) => r.designFile), ...generations.map((r) => r.imageFile)].filter(
            (f): f is string => Boolean(f),
          ),
        ),
      ];
      for (const file of files) await deleteImage(file);
      await prisma.orderIntake.deleteMany({ where: { shop, orderId: { in: orderIds } } });
      await prisma.generation.deleteMany({ where: { shop, orderId: { in: orderIds } } });
    }
    await logDataAccess({
      shop,
      actor: "webhook",
      action: "customers.redact",
      targetType: "customer",
    });
    return new Response();
  }

  if (normalized === "shop/redact") {
    try {
      await purgeShopData(shop);
    } catch (error) {
      console.warn("[shop/redact] purge failed:", error instanceof Error ? error.message : error);
    }
    return new Response();
  }

  return new Response();
};
