import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { createIntakesForOrder, type OrderWebhookPayload } from "../lib/intake.server";
import type { AdminGraphql } from "../lib/product.server";

/**
 * orders/create webhook:
 *   1. Links AI designs (hidden line property `_ai_gen`) to the order.
 *   2. Creates order-intake rows for custom-eligible lines that arrived with
 *      no design (any channel, including agentic checkout), holds fulfillment
 *      when configured and emails the buyer their intake link.
 *
 * Note: order webhooks contain protected customer data. We read line item
 * properties, order id/name and the buyer email (for the intake link) only.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload, topic, admin } = await authenticate.webhook(request);
  console.log(`[ai-customizer] received ${topic} webhook for ${shop}`);

  const order = payload as OrderWebhookPayload;
  const orderId =
    order.admin_graphql_api_id || (order.id ? `gid://shopify/Order/${order.id}` : null);

  try {
    if (orderId) {
      const generationIds = new Set<string>();
      for (const line of order.line_items ?? []) {
        for (const prop of line.properties ?? []) {
          if (prop.name === "_ai_gen" && prop.value) {
            generationIds.add(String(prop.value));
          }
        }
      }
      if (generationIds.size > 0) {
        const result = await prisma.generation.updateMany({
          where: { shop, id: { in: [...generationIds] } },
          data: { orderId, orderName: order.name ?? null },
        });
        console.log(
          `[ai-customizer] order ${order.name ?? orderId}: linked ${result.count} AI design(s)`,
        );
      }
    }
  } catch (error) {
    console.error("[ai-customizer] design linking error:", error);
  }

  try {
    const intake = await createIntakesForOrder({
      shop,
      admin: (admin ?? null) as AdminGraphql | null,
      order,
    });
    if (intake.created > 0) {
      console.log(
        `[ai-customizer] order ${order.name ?? orderId ?? ""}: created ${intake.created} intake(s), holds=${intake.holdIds.length}`,
      );
    }
  } catch (error) {
    // Never fail the webhook (Shopify would retry for days); log and move on.
    console.error("[ai-customizer] order intake error:", error);
  }

  return new Response(null, { status: 200 });
};
