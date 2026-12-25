import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { jsonError, preflight, readJsonBody } from "../lib/http.server";

/**
 * App proxy: POST /apps/ai-customizer/added
 *
 * Metric ping fired by the widget / checkout extension after a generated
 * design is attached to a cart line. Marks the generation as added-to-cart.
 */
export async function action({ request }: ActionFunctionArgs) {
  if (request.method === "OPTIONS") return preflight();

  const { session } = await authenticate.public.appProxy(request);
  const shop = session?.shop;
  if (!shop) return jsonError(401, "SHOP_NOT_FOUND", "This store is not connected to the app.");

  const body = await readJsonBody(request);
  const generationId = typeof body?.generationId === "string" ? body.generationId : "";
  if (!/^[a-z0-9]{8,40}$/i.test(generationId)) {
    return jsonError(400, "INVALID_INPUT", "Missing generation id.");
  }

  await prisma.generation.updateMany({
    where: { id: generationId, shop },
    data: { addedToCart: true },
  });
  return new Response(null, { status: 204 });
}

export async function loader() {
  return jsonError(405, "METHOD_NOT_ALLOWED", "Use POST.");
}
