import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { approveIntake } from "../lib/intake.server";
import { json, jsonError, preflight, readJsonBody } from "../lib/http.server";
import type { AdminGraphql } from "../lib/product.server";

/**
 * App proxy: POST /apps/ai-customizer/intake-approve
 *
 * Body: { token, generationId, prompt?, presetId? }
 * Approves the design for an order intake: stores the design on the intake,
 * writes order metafields, tags the order and releases our fulfillment hold.
 */
export async function action({ request }: ActionFunctionArgs) {
  if (request.method === "OPTIONS") return preflight();
  if (request.method !== "POST") {
    return jsonError(405, "METHOD_NOT_ALLOWED", "Use POST.");
  }

  const { session, admin } = await authenticate.public.appProxy(request);
  const shop = session?.shop;
  if (!shop) {
    return jsonError(401, "SHOP_NOT_FOUND", "This store is not connected to the app.");
  }

  const body = await readJsonBody(request);
  const token = String(body?.token ?? "");
  const generationId = String(body?.generationId ?? "");
  if (!/^[a-f0-9]{24,80}$/i.test(token)) {
    return jsonError(400, "INVALID_INPUT", "Missing intake token.");
  }
  if (!/^[a-z0-9]{8,40}$/i.test(generationId)) {
    return jsonError(400, "INVALID_INPUT", "Missing design id.");
  }

  const result = await approveIntake({
    shop,
    admin: (admin ?? null) as AdminGraphql | null,
    token,
    generationId,
    prompt: typeof body?.prompt === "string" ? body.prompt : null,
    presetId: typeof body?.presetId === "string" ? body.presetId : null,
  });
  if (!result.ok) {
    return jsonError(result.status, result.code, result.error);
  }
  return json({ ok: true, status: "approved", alreadyApproved: result.alreadyApproved === true });
}

export async function loader() {
  return jsonError(405, "METHOD_NOT_ALLOWED", "Use POST.");
}
