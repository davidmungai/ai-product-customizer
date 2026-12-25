import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { purgeShopData } from "../lib/retention.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  // Data-protection policy: when the app is uninstalled, delete every record
  // and file stored for the shop (intakes, designs, images, settings, sessions,
  // access logs). Idempotent: webhooks can be retried or arrive twice.
  try {
    await purgeShopData(shop);
  } catch (error) {
    console.warn("[uninstall] purge failed:", error instanceof Error ? error.message : error);
  }

  return new Response();
};
