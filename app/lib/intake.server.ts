/**
 * Order intake (post-order customization):
 *
 *   1. orders/create webhook -> for every "custom-eligible" line item that has
 *      no design yet (any channel: storefront, draft order, agentic checkout),
 *      create an OrderIntake with a signed-ish random token.
 *   2. Optionally hold the order's fulfillment orders until the buyer approves.
 *   3. Buyer opens the intake page (app proxy URL on the store domain),
 *      generates a design with the existing AI pipeline, approves it.
 *   4. Approval writes order metafields, tags the order and releases our hold.
 *
 * All Shopify Admin API calls are best-effort: the intake row is the source of
 * truth and every sync step is wrapped so a permissions hiccup never loses an
 * intake.
 */
import { randomBytes } from "node:crypto";
import prisma from "../db.server";
import { PROXY_PREFIX } from "./http.server";
import type { AdminGraphql } from "./product.server";
import { sendIntakeEmail } from "./email.server";
import { encryptPii } from "./crypto.server";
import { logDataAccess } from "./accesslog.server";

export interface IntakeSettings {
  enabled: boolean;
  tag: string;
  deadlineHours: number;
  holdFulfillment: boolean;
}

export interface OrderWebhookLineItem {
  id?: number;
  variant_id?: number | null;
  product_id?: number | null;
  title?: string;
  variant_title?: string | null;
  quantity?: number;
  gift_card?: boolean;
  requires_shipping?: boolean;
  properties?: Array<{ name?: string; value?: string }>;
}

export interface OrderWebhookPayload {
  id?: number;
  name?: string;
  admin_graphql_api_id?: string;
  email?: string | null;
  contact_email?: string | null;
  line_items?: OrderWebhookLineItem[];
}

const HOLD_REASON = "OTHER";
const HOLD_NOTE = "AI Customizer: awaiting customer design approval";
export const TAG_AWAITING = "intake_awaiting_buyer";
export const TAG_APPROVED = "design_approved";
const METAFIELD_NAMESPACE = "custom_intake";

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function getIntakeSettings(shop: string): Promise<IntakeSettings> {
  const row = await prisma.shopSettings.upsert({
    where: { shop },
    update: {},
    create: { shop, presets: "" },
  });
  return {
    enabled: row.intakeEnabled,
    tag: row.intakeTag,
    deadlineHours: row.intakeDeadlineHours,
    holdFulfillment: row.intakeHoldFulfillment,
  };
}

export async function updateIntakeSettings(
  shop: string,
  patch: Partial<IntakeSettings>,
): Promise<IntakeSettings> {
  const data: {
    intakeEnabled?: boolean;
    intakeTag?: string;
    intakeDeadlineHours?: number;
    intakeHoldFulfillment?: boolean;
  } = {};
  if (typeof patch.enabled === "boolean") data.intakeEnabled = patch.enabled;
  if (typeof patch.tag === "string") {
    data.intakeTag = patch.tag.trim().slice(0, 40) || "custom-order";
  }
  if (typeof patch.deadlineHours === "number") {
    data.intakeDeadlineHours = Math.min(Math.max(Math.trunc(patch.deadlineHours), 1), 720);
  }
  if (typeof patch.holdFulfillment === "boolean") {
    data.intakeHoldFulfillment = patch.holdFulfillment;
  }
  await prisma.shopSettings.upsert({
    where: { shop },
    update: data,
    create: { shop, presets: "", ...data },
  });
  return getIntakeSettings(shop);
}

// ---------------------------------------------------------------------------
// Tokens, URLs, statuses
// ---------------------------------------------------------------------------

export function newIntakeToken(): string {
  return randomBytes(24).toString("hex");
}

export function intakeUrl(shop: string, token: string): string {
  return `https://${shop}${PROXY_PREFIX}/intake?token=${token}`;
}

export function designImageUrl(shop: string, generationId: string): string {
  return `https://${shop}${PROXY_PREFIX}/image/${generationId}`;
}

/** awaiting_buyer | approved | expired | cancelled */
export function displayStatus(intake: { status: string; tokenExpiresAt: Date }): string {
  if (intake.status === "awaiting_buyer" && intake.tokenExpiresAt.getTime() < Date.now()) {
    return "expired";
  }
  return intake.status;
}

// ---------------------------------------------------------------------------
// Line eligibility
// ---------------------------------------------------------------------------

export function hasDesignProperties(line: OrderWebhookLineItem): boolean {
  return (line.properties ?? []).some((prop) => prop.name === "_ai_gen" && prop.value);
}

export function isCustomEligibleLine(line: OrderWebhookLineItem): boolean {
  if (!line.id) return false;
  if (line.gift_card) return false;
  if (line.requires_shipping === false) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Admin GraphQL helpers (all best-effort)
// ---------------------------------------------------------------------------

async function gql(
  admin: AdminGraphql,
  query: string,
  variables: Record<string, unknown>,
): Promise<Record<string, any>> {
  const response = await admin.graphql(query, { variables });
  const payload = (await response.json()) as {
    data?: Record<string, any>;
    errors?: Array<{ message?: string }>;
  };
  if (payload.errors?.length) {
    throw new Error(`Admin GraphQL errors: ${JSON.stringify(payload.errors).slice(0, 200)}`);
  }
  return payload.data ?? {};
}

async function fetchProductTags(
  admin: AdminGraphql,
  productIds: string[],
): Promise<Record<string, string[]>> {
  const result: Record<string, string[]> = {};
  const ids = productIds.filter(Boolean).map((id) => `gid://shopify/Product/${id}`);
  if (!ids.length) return result;
  const data = await gql(
    admin,
    `#graphql
      query IntakeProductTags($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on Product { id tags }
        }
      }`,
    { ids },
  );
  for (const node of (data.nodes ?? []) as Array<{ id?: string; tags?: string[] }>) {
    if (!node?.id) continue;
    const numeric = String(node.id).split("/").pop() ?? "";
    result[numeric] = (node.tags ?? []).map(String);
  }
  return result;
}

async function holdOrderFulfillment(
  admin: AdminGraphql,
  orderGid: string,
): Promise<Array<{ fulfillmentOrderId: string; holdId: string }>> {
  const holds: Array<{ fulfillmentOrderId: string; holdId: string }> = [];
  const data = await gql(
    admin,
    `#graphql
      query IntakeFulfillmentOrders($id: ID!) {
        order(id: $id) {
          fulfillmentOrders(first: 10) { nodes { id status } }
        }
      }`,
    { id: orderGid },
  );
  const nodes = (data.order?.fulfillmentOrders?.nodes ?? []) as Array<{
    id?: string;
    status?: string;
  }>;
  for (const node of nodes) {
    if (!node?.id) continue;
    if (node.status === "CLOSED" || node.status === "CANCELLED") continue;
    try {
      const held = await gql(
        admin,
        `#graphql
          mutation HoldFulfillmentOrder($id: ID!, $hold: FulfillmentOrderHoldInput!) {
            fulfillmentOrderHold(id: $id, fulfillmentHold: $hold) {
              fulfillmentHold { id }
              userErrors { field message }
            }
          }`,
        {
          id: node.id,
          hold: { reason: HOLD_REASON, reasonNotes: HOLD_NOTE },
        },
      );
      const errors = (held.fulfillmentOrderHold?.userErrors ?? []) as Array<{ message?: string }>;
      if (errors.length) {
        console.warn("[intake] fulfillment hold userErrors:", errors);
        continue;
      }
      const holdId = held.fulfillmentOrderHold?.fulfillmentHold?.id;
      if (holdId) holds.push({ fulfillmentOrderId: String(node.id), holdId: String(holdId) });
    } catch (error) {
      console.warn(`[intake] fulfillment hold failed for ${node.id}:`, error);
    }
  }
  return holds;
}

async function releaseFulfillmentHolds(
  admin: AdminGraphql,
  holds: Array<{ fulfillmentOrderId: string; holdId: string }>,
): Promise<boolean> {
  let released = false;
  for (const hold of holds) {
    try {
      const data = await gql(
        admin,
        `#graphql
          mutation ReleaseFulfillmentHold($id: ID!, $holdIds: [ID!]) {
            fulfillmentOrderReleaseHold(id: $id, holdIds: $holdIds) {
              userErrors { field message }
            }
          }`,
        { id: hold.fulfillmentOrderId, holdIds: [hold.holdId] },
      );
      const errors = (data.fulfillmentOrderReleaseHold?.userErrors ?? []) as Array<{
        message?: string;
      }>;
      if (errors.length) {
        console.warn("[intake] release hold userErrors:", errors);
      } else {
        released = true;
      }
    } catch (error) {
      console.warn(`[intake] release hold failed for ${hold.fulfillmentOrderId}:`, error);
    }
  }
  return released;
}

async function addOrderTags(
  admin: AdminGraphql,
  orderGid: string,
  tags: string[],
): Promise<boolean> {
  try {
    const data = await gql(
      admin,
      `#graphql
        mutation IntakeAddTags($id: ID!, $tags: [String!]!) {
          tagsAdd(id: $id, tags: $tags) { userErrors { field message } }
        }`,
      { id: orderGid, tags },
    );
    const errors = (data.tagsAdd?.userErrors ?? []) as Array<{ message?: string }>;
    if (errors.length) {
      console.warn("[intake] tagsAdd userErrors:", errors);
      return false;
    }
    return true;
  } catch (error) {
    console.warn("[intake] tagsAdd failed:", error);
    return false;
  }
}

async function removeOrderTags(
  admin: AdminGraphql,
  orderGid: string,
  tags: string[],
): Promise<boolean> {
  try {
    const data = await gql(
      admin,
      `#graphql
        mutation IntakeRemoveTags($id: ID!, $tags: [String!]!) {
          tagsRemove(id: $id, tags: $tags) { userErrors { field message } }
        }`,
      { id: orderGid, tags },
    );
    const errors = (data.tagsRemove?.userErrors ?? []) as Array<{ message?: string }>;
    if (errors.length) {
      console.warn("[intake] tagsRemove userErrors:", errors);
      return false;
    }
    return true;
  } catch (error) {
    console.warn("[intake] tagsRemove failed:", error);
    return false;
  }
}

export async function writeOrderMetafields(
  admin: AdminGraphql,
  orderGid: string,
  fields: Record<string, string>,
): Promise<boolean> {
  try {
    // single_line_text_field rejects blank values — skip empty fields instead
    // of failing the whole metafieldsSet batch (e.g. `preset` when none was used).
    const metafields = Object.entries(fields)
      .filter(([, value]) => String(value ?? "").trim() !== "")
      .map(([key, value]) => ({
        ownerId: orderGid,
        namespace: METAFIELD_NAMESPACE,
        key,
        type: "single_line_text_field",
        value: String(value ?? "").slice(0, 2000),
      }));
    if (!metafields.length) return true;
    const data = await gql(
      admin,
      `#graphql
        mutation IntakeSetMetafields($metafields: [MetafieldsSetInput!]!) {
          metafieldsSet(metafields: $metafields) { userErrors { field message } }
        }`,
      { metafields },
    );
    const errors = (data.metafieldsSet?.userErrors ?? []) as Array<{ message?: string }>;
    if (errors.length) {
      console.warn("[intake] metafieldsSet userErrors:", errors);
      return false;
    }
    return true;
  } catch (error) {
    console.warn("[intake] metafieldsSet failed:", error);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Order webhook -> intakes
// ---------------------------------------------------------------------------

export interface CreateIntakesResult {
  created: number;
  holdIds: string[];
}

export async function createIntakesForOrder(params: {
  shop: string;
  admin: AdminGraphql | null | undefined;
  order: OrderWebhookPayload;
}): Promise<CreateIntakesResult> {
  const { shop, admin, order } = params;
  const result: CreateIntakesResult = { created: 0, holdIds: [] };

  const settings = await getIntakeSettings(shop);
  if (!settings.enabled) return result;

  const orderGid =
    order.admin_graphql_api_id || (order.id ? `gid://shopify/Order/${order.id}` : null);
  if (!orderGid) return result;

  const lines = (order.line_items ?? []).filter(
    (line) => isCustomEligibleLine(line) && !hasDesignProperties(line),
  );
  if (!lines.length) return result;

  // Eligibility: product carries the merchant-configured tag.
  let tagsByProduct: Record<string, string[]> = {};
  const productIds = [...new Set(lines.map((line) => String(line.product_id ?? "")).filter(Boolean))];
  if (admin && productIds.length) {
    try {
      tagsByProduct = await fetchProductTags(admin, productIds);
    } catch (error) {
      console.warn("[intake] product tag lookup failed:", error);
    }
  }
  const devAll =
    process.env.NODE_ENV !== "production" && process.env.AI_CUSTOMIZER_DEV_INTAKE_ALL === "1";
  const wanted = settings.tag.trim().toLowerCase();
  const qualified = lines.filter((line) => {
    const tags = tagsByProduct[String(line.product_id ?? "")] ?? [];
    return devAll || tags.some((tag) => tag.trim().toLowerCase() === wanted);
  });
  if (!qualified.length) return result;

  const orderName = order.name ?? null;
  const orderNumber = orderName ? orderName.replace(/[^0-9]/g, "") || null : null;
  const buyerEmail = order.email ?? order.contact_email ?? null;
  const expiresInMs = settings.deadlineHours * 60 * 60 * 1000;

  const rows: Array<{ token: string; productTitle: string | null; customerEmail: string | null; tokenExpiresAt: Date }> = [];
  for (const line of qualified) {
    const lineItemId = String(line.id);
    try {
      const row = await prisma.orderIntake.create({
        data: {
          shop,
          orderId: orderGid,
          orderName,
          orderNumber,
          lineItemId,
          variantId: line.variant_id ? String(line.variant_id) : null,
          productId: line.product_id ? String(line.product_id) : null,
          productTitle: line.title ?? null,
          variantTitle: line.variant_title ?? null,
          quantity: line.quantity ?? 1,
          // Personal data at rest is encrypted (AES-256-GCM), see lib/crypto.server.ts
          customerEmail: encryptPii(buyerEmail),
          status: "awaiting_buyer",
          token: newIntakeToken(),
          tokenExpiresAt: new Date(Date.now() + expiresInMs),
        },
      });
      rows.push({
        token: row.token,
        productTitle: row.productTitle,
        // plaintext only in memory for the notification email; never logged
        customerEmail: buyerEmail,
        tokenExpiresAt: row.tokenExpiresAt,
      });
    } catch (error) {
      // Unique constraint: an intake already exists for this order line.
      console.warn(
        "[intake] create skipped for line",
        lineItemId,
        error instanceof Error ? error.message.slice(0, 120) : error,
      );
    }
  }
  result.created = rows.length;
  if (!rows.length) return result;

  // Best-effort Shopify sync: hold fulfillment, tag, metafields.
  if (admin) {
    if (settings.holdFulfillment) {
      try {
        const holds = await holdOrderFulfillment(admin, orderGid);
        for (const hold of holds) {
          await prisma.orderIntake.updateMany({
            where: { shop, orderId: orderGid, holdId: null },
            data: { fulfillmentOrderId: hold.fulfillmentOrderId, holdId: hold.holdId },
          });
        }
        result.holdIds = holds.map((hold) => hold.holdId);
      } catch (error) {
        console.warn("[intake] hold step failed:", error);
      }
    }
    await addOrderTags(admin, orderGid, [TAG_AWAITING]);
    await writeOrderMetafields(admin, orderGid, {
      status: "awaiting_buyer",
      items: String(rows.length),
    });
  }

  // Buyer notification (skipped silently when email is not configured).
  for (const row of rows) {
    try {
      await sendIntakeEmail({
        to: row.customerEmail,
        shop,
        orderName: orderName ?? undefined,
        productTitle: row.productTitle ?? undefined,
        link: intakeUrl(shop, row.token),
        expiresAt: row.tokenExpiresAt,
      });
    } catch (error) {
      console.warn("[intake] email failed:", error);
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Approval
// ---------------------------------------------------------------------------

export type ApproveResult =
  | { ok: true; alreadyApproved?: boolean }
  | { ok: false; status: number; code: string; error: string };

export async function approveIntake(params: {
  shop: string;
  admin: AdminGraphql | null | undefined;
  token: string;
  generationId: string;
  prompt?: string | null;
  presetId?: string | null;
}): Promise<ApproveResult> {
  const { shop, admin, token, generationId } = params;

  const intake = await prisma.orderIntake.findUnique({ where: { token } });
  if (!intake || intake.shop !== shop) {
    return { ok: false, status: 404, code: "NOT_FOUND", error: "This link is not valid." };
  }
  if (intake.status === "approved") {
    return { ok: true, alreadyApproved: true };
  }
  if (intake.status === "cancelled") {
    return {
      ok: false,
      status: 410,
      code: "CANCELLED",
      error: "This customization request was cancelled.",
    };
  }
  if (intake.tokenExpiresAt.getTime() < Date.now()) {
    return {
      ok: false,
      status: 410,
      code: "EXPIRED",
      error: "This link has expired. Contact the store for a new link.",
    };
  }

  const generation = await prisma.generation.findFirst({
    where: { id: generationId, shop, status: "done" },
  });
  if (!generation?.imageFile) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_DESIGN",
      error: "Generate a design before approving.",
    };
  }

  const prompt =
    typeof params.prompt === "string"
      ? params.prompt.replace(/\s+/g, " ").trim().slice(0, 300)
      : generation.prompt || null;

  const updated = await prisma.orderIntake.update({
    where: { id: intake.id },
    data: {
      status: "approved",
      generationId: generation.id,
      designFile: generation.imageFile,
      designContentType: generation.contentType,
      prompt: prompt || null,
      presetName: generation.presetName,
      approvedAt: new Date(),
    },
  });

  await logDataAccess({
    shop,
    actor: "buyer",
    action: "intake.approve",
    targetType: "order_intake",
    targetId: intake.id,
  });

  if (admin) {
    if (updated.fulfillmentOrderId && updated.holdId) {
      await releaseFulfillmentHolds(admin, [
        { fulfillmentOrderId: updated.fulfillmentOrderId, holdId: updated.holdId },
      ]);
    }
    await writeOrderMetafields(admin, updated.orderId, {
      status: "approved",
      approved_at: (updated.approvedAt ?? new Date()).toISOString(),
      design_url: designImageUrl(shop, generation.id),
      prompt: updated.prompt ?? "",
      preset: updated.presetName ?? "",
    });
    await addOrderTags(admin, updated.orderId, [TAG_APPROVED]);
    await removeOrderTags(admin, updated.orderId, [TAG_AWAITING]);
  }

  return { ok: true };
}
