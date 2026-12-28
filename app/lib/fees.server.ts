import prisma from "../db.server";
import type { AdminGraphql } from "./product.server";
import { feeTable, listCustomizations } from "./customizations.server";

/**
 * Customization fees at checkout.
 *
 * The fee is applied by a Cart Transform function (extensions/ai-customizer-fee):
 * the product's rule stores the per-item fee in the app-owned product metafield
 * `$app.fee_cents`; the function reads it and, for any cart line carrying an AI
 * design (the "AI Design" line property), re-prices the line with `lineExpand`
 * (unit price + fee). Because the fee comes from the metafield, shoppers can't
 * change it from the browser.
 *
 * A shop can have one cart transform per app. This module creates it with the
 * Admin API (`cartTransformCreate`) the first time the merchant turns fees on,
 * and removes it when they turn them off.
 */

const FUNCTION_TITLE_HINT = "customization fee";

interface ShopifyFunctionNode {
  id: string;
  title: string;
  apiType: string;
  handle: string;
}

export interface FeeFunction {
  id: string;
  handle: string;
}

async function gql<T>(
  admin: AdminGraphql,
  query: string,
  variables?: Record<string, unknown>,
): Promise<T | null> {
  const res = await admin.graphql(query, variables ? { variables } : undefined);
  const payload = (await res.json()) as { data?: T; errors?: Array<{ message?: string }> };
  if (payload.errors?.length) {
    console.warn("[fees] graphql errors:", JSON.stringify(payload.errors).slice(0, 300));
  }
  return payload.data ?? null;
}

/** Find this app's cart transform function (deployed with `shopify app deploy`). */
export async function findFeeFunction(admin: AdminGraphql): Promise<FeeFunction | null> {
  const data = await gql<{ shopifyFunctions?: { nodes?: ShopifyFunctionNode[] } }>(
    admin,
    `#graphql
          query AiCustomizerFeeFunctions {
      shopifyFunctions(first: 100) { nodes { id title apiType handle } }
    }`,
  );
  const nodes = data?.shopifyFunctions?.nodes ?? [];
  // apiType is returned lowercase (e.g. "cart_transform") — match case-insensitively.
  const transforms = nodes.filter((n) =>
    String(n.apiType ?? "").toLowerCase().includes("cart_transform"),
  );
  const match =
    transforms.find((n) => n.title.toLowerCase().includes(FUNCTION_TITLE_HINT)) ?? transforms[0];
  return match ? { id: match.id, handle: match.handle } : null;
}

export interface FeesResult {
  ok: boolean;
  error?: string;
}

/**
 * Keep the product metafield the cart transform function reads in sync with
 * the rule saved in our DB: namespace `$app`, key `fee_cents` (integer minor
 * units). The function only charges lines whose product fee is > 0.
 */
export async function syncFeeMetafield(
  admin: AdminGraphql,
  productId: string,
  feeCents: number,
): Promise<void> {
  const productGid = productId.startsWith("gid://") ? productId : `gid://shopify/Product/${productId}`;
  try {
    const response = await admin.graphql(
      `#graphql
          mutation AiCustomizerSetFeeMetafield($metafields: [MetafieldsSetInput!]!) {
        metafieldsSet(metafields: $metafields) { userErrors { field message } }
      }`,
      {
        variables: {
          metafields: [
            {
              ownerId: productGid,
              namespace: "$app",
              key: "fee_cents",
              type: "number_integer",
              value: String(Math.max(0, Math.round(feeCents))),
            },
          ],
        },
      },
    );
    const payload = (await response.json()) as {
      data?: { metafieldsSet?: { userErrors?: Array<{ field?: string[]; message?: string }> } };
      errors?: Array<{ message?: string }>;
    };
    const userErrors = payload.data?.metafieldsSet?.userErrors ?? [];
    if (userErrors.length) {
      console.warn("[fees] product fee metafield sync userErrors:", JSON.stringify(userErrors).slice(0, 300));
    }
    if (payload.errors?.length) {
      console.warn("[fees] product fee metafield sync graphql errors:", JSON.stringify(payload.errors).slice(0, 300));
    }
  } catch (error) {
    console.warn(
      "[fees] product fee metafield sync failed:",
      error instanceof Error ? error.message.slice(0, 160) : error,
    );
  }
}

/**
 * Keep the per-option fee table in sync on the product metafield `$app.fee_table`
 * (JSON): `{ [optionId]: cents, ["optionId.choiceId"]: cents }`. The cart
 * transform function prices each chosen option from this table.
 */
export async function syncOptionFeeTable(
  admin: AdminGraphql,
  shop: string,
  productId: string,
): Promise<void> {
  const productGid = productId.startsWith("gid://") ? productId : `gid://shopify/Product/${productId}`;
  try {
    const customizations = await listCustomizations(shop, productId);
    const table = feeTable(customizations);
    const response = await admin.graphql(
      `#graphql
          mutation AiCustomizerSetFeeTable($metafields: [MetafieldsSetInput!]!) {
        metafieldsSet(metafields: $metafields) { userErrors { field message } }
      }`,
      {
        variables: {
          metafields: [
            {
              ownerId: productGid,
              namespace: "$app",
              key: "fee_table",
              type: "json",
              value: JSON.stringify(table),
            },
          ],
        },
      },
    );
    const payload = (await response.json()) as {
      data?: { metafieldsSet?: { userErrors?: Array<{ field?: string[]; message?: string }> } };
      errors?: Array<{ message?: string }>;
    };
    if (payload.data?.metafieldsSet?.userErrors?.length) {
      console.warn("[fees] fee table sync userErrors:", JSON.stringify(payload.data.metafieldsSet.userErrors).slice(0, 300));
    }
    if (payload.errors?.length) {
      console.warn("[fees] fee table sync graphql errors:", JSON.stringify(payload.errors).slice(0, 300));
    }
  } catch (error) {
    console.warn(
      "[fees] fee table sync failed:",
      error instanceof Error ? error.message.slice(0, 160) : error,
    );
  }
}

/** Activate the cart transform for the shop. Idempotent. */
export async function enableFees(admin: AdminGraphql, shop: string): Promise<FeesResult> {
  const settings = await prisma.shopSettings.findUnique({ where: { shop } });
  if (settings?.cartTransformId) return { ok: true };

  const fn = await findFeeFunction(admin);
  if (!fn) {
    return {
      ok: false,
      error:
        "The fee function hasn't been deployed yet. Run `shopify app deploy` to release it, then try again.",
    };
  }

  // Reuse a transform that already exists for our function (e.g. if the
  // settings row was lost) instead of failing with "already exists".
  const existing = await gql<{
    cartTransforms?: { nodes?: Array<{ id: string; functionId: string }> };
  }>(
    admin,
    `#graphql
          query AiCustomizerCartTransforms {
      cartTransforms(first: 10) { nodes { id functionId } }
    }`,
  );
  let id: string | null =
    existing?.cartTransforms?.nodes?.find((node) => node.functionId === fn.id)?.id ?? null;

  if (!id) {
    const data = await gql<{
      cartTransformCreate?: {
        cartTransform?: { id: string } | null;
        userErrors?: Array<{ field?: string[]; message?: string }>;
      };
    }>(
      admin,
      `#graphql
          mutation AiCustomizerCartTransformCreate($functionHandle: String!, $blockOnFailure: Boolean!) {
      cartTransformCreate(functionHandle: $functionHandle, blockOnFailure: $blockOnFailure) {
        cartTransform { id }
        userErrors { field message }
      }
    }`,
      { functionHandle: fn.handle, blockOnFailure: false },
    );
    const errors = data?.cartTransformCreate?.userErrors ?? [];
    id = data?.cartTransformCreate?.cartTransform?.id ?? null;
    if (errors.length || !id) {
      return { ok: false, error: errors[0]?.message || "Shopify didn't create the cart transform." };
    }
  }

  await prisma.shopSettings.upsert({
    where: { shop },
    update: { cartTransformId: id },
    create: { shop, presets: "", cartTransformId: id },
  });
  return { ok: true };
}

/** Remove the cart transform for the shop. Idempotent. */
export async function disableFees(admin: AdminGraphql, shop: string): Promise<FeesResult> {
  const settings = await prisma.shopSettings.findUnique({ where: { shop } });
  const id = settings?.cartTransformId;
  if (!id) return { ok: true };

  const data = await gql<{
    cartTransformDelete?: { deletedId?: string; userErrors?: Array<{ message?: string }> };
  }>(
    admin,
    `#graphql
          mutation AiCustomizerCartTransformDelete($id: ID!) {
      cartTransformDelete(id: $id) { deletedId userErrors { field message } }
    }`,
    { id },
  );
  const errors = data?.cartTransformDelete?.userErrors ?? [];
  if (errors.length) {
    return { ok: false, error: errors[0]?.message || "Shopify didn't delete the cart transform." };
  }
  await prisma.shopSettings.update({ where: { shop }, data: { cartTransformId: null } });
  return { ok: true };
}
