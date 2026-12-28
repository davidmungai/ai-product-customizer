import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getShopSettings } from "../lib/settings.server";
import { composePrompt, sanitizePrompt } from "../lib/prompt.server";
import { editProductImage, AiServiceError } from "../lib/segmind.server";
import { saveImage } from "../lib/storage.server";
import {
  clientIpFromHeaders,
  effectiveQuota,
  getUsage,
  hashIp,
} from "../lib/quota.server";
import { resolvePlan } from "../lib/billing.server";
import { fetchProductImage, ProductSourceError, type AdminGraphql } from "../lib/product.server";
import { effectiveProductConfig, getProductRule } from "../lib/productrule.server";
import {
  customizationPrompt,
  listCustomizations,
  optsAttribute,
  resolveSelection,
} from "../lib/customizations.server";
import {
  imageUrlFor,
  json,
  jsonError,
  preflight,
  readJsonBody,
} from "../lib/http.server";

const SURFACES = new Set(["product", "cart", "checkout", "order"]);

function digitsOnly(value: unknown): string {
  return String(value ?? "").replace(/[^0-9]/g, "").slice(0, 20);
}

/**
 * App proxy: POST /apps/ai-customizer/generate
 *
 * Body (JSON, sent as application/json or text/plain to avoid CORS preflight):
 *   { productId, variantId?, prompt?, presetId?, surface?, productTitle? }
 *
 * Flow: validate -> quota/rate limits -> fetch product's canonical image via
 * Admin API -> compose prompt -> Segmind edit -> store image -> return a
 * generationId + storefront-relative image URL.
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
  if (!body) {
    return jsonError(400, "INVALID_INPUT", "Request body must be valid JSON.");
  }

  const settings = await getShopSettings(shop);
  if (!settings.enabled) {
    return jsonError(403, "DISABLED", "AI customization is turned off for this store.");
  }

  const surface = SURFACES.has(String(body.surface)) ? String(body.surface) : "product";
  const productId = digitsOnly(body.productId);
  if (!productId) {
    return jsonError(400, "INVALID_INPUT", "Missing product id.");
  }
  const variantId = digitsOnly(body.variantId) || null;

  // Per-product rules: on/off, allowed styles, free-text prompt, surcharge.
  const rule = await getProductRule(shop, productId);
  const cfg = effectiveProductConfig(settings, rule);
  if (!cfg.enabled) {
    return jsonError(403, "DISABLED", "AI customization is turned off for this product.");
  }

  // Product customizations (color, size, engraving…) — validated and priced
  // from the stored definitions, never from client-supplied amounts.
  const customizationDefs = await listCustomizations(shop, productId);
  const selection = resolveSelection(customizationDefs, body.customizations);
  if (!selection.ok) {
    return jsonError(
      422,
      "INVALID_CUSTOMIZATION",
      selection.errors[0] ?? "Please check your customization choices.",
    );
  }
  const customizations = selection.items;

  let shopperPrompt = sanitizePrompt(body.prompt ?? "", cfg.maxPromptLength);
  if (!cfg.allowFreeform) {
    // Free-text is off for this product: only preset styles can be used.
    shopperPrompt = "";
  }
  const requestedPresetId = typeof body.presetId === "string" ? body.presetId : "";
  const preset = requestedPresetId
    ? cfg.presets.find((item) => item.id === requestedPresetId)
    : undefined;
  if (requestedPresetId && !preset) {
    return jsonError(422, "INVALID_PRESET", "That style isn't available for this product.");
  }
  if ((!shopperPrompt || shopperPrompt.length < 2) && !preset && customizations.length === 0) {
    return jsonError(
      400,
      "INVALID_INPUT",
      cfg.allowFreeform
        ? `Describe your design in a few words (up to ${cfg.maxPromptLength} characters) or pick a style.`
        : "Pick one of the styles available for this product.",
    );
  }

  // --- Quotas & rate limiting -------------------------------------------------
  const ipHash = hashIp(clientIpFromHeaders(request.headers));
  const { plan } = await resolvePlan({
    admin: (admin ?? null) as AdminGraphql | null,
    shop,
  });
  const quota = effectiveQuota(settings.monthlyQuota, plan);
  const usage = await getUsage(shop, ipHash);
  if (usage.monthCount >= quota) {
    return jsonError(
      429,
      "QUOTA_REACHED",
      "This store has reached its monthly AI design limit. Please try again next month.",
    );
  }
  if (ipHash && usage.hourCount >= settings.hourlyLimit) {
    return jsonError(
      429,
      "RATE_LIMITED",
      "You've made several designs in a short time. Please wait a bit and try again.",
    );
  }

  // --- Source image -----------------------------------------------------------
  // Always use the product's real image from the Admin API (never a browser-supplied
  // URL, and never a placeholder). If the product has no image there is nothing to
  // edit — stop and tell the shopper we can't customize it right now.
  let product: { title: string; imageUrl: string };
  if (!admin) {
    return jsonError(
      503,
      "NOT_INSTALLED",
      "The app session for this store is unavailable. Please reinstall the app.",
    );
  }
  try {
    product = await fetchProductImage(admin as unknown as AdminGraphql, productId);
  } catch (error) {
    if (error instanceof ProductSourceError && error.code === "PRODUCT_NO_IMAGE") {
      return jsonError(
        422,
        "PRODUCT_NO_IMAGE",
        "We can't customize this product at this time because it has no image yet.",
      );
    }
    console.error(`[ai-customizer] product lookup failed for ${shop}/${productId}:`, error);
    return jsonError(
      404,
      "PRODUCT_NOT_FOUND",
      "We can't customize this product at this time. Please try again later.",
    );
  }

  // The shopper's customization choices are part of what the AI is asked to do.
  const customLine = customizationPrompt(customizations);
  const combinedPrompt = [customLine, shopperPrompt].filter(Boolean).join(". ");

  const finalPrompt = composePrompt({
    template: settings.promptTemplate,
    shopperPrompt: combinedPrompt,
    presetPrompt: preset?.prompt ?? "",
    productTitle: product.title,
  });

  const generation = await prisma.generation.create({
    data: {
      shop,
      productId,
      variantId,
      productTitle: product.title,
      prompt: shopperPrompt ?? "",
      presetId: preset?.id ?? null,
      presetName: preset?.name ?? null,
      finalPrompt,
      sourceImageUrl: product.imageUrl,
      status: "pending",
      surface,
      ipHash,
      customizations: customizations.length ? JSON.stringify(customizations) : null,
      totalFeeCents: selection.totalFeeCents,
    },
  });

  try {
    const image = await editProductImage({
      prompt: finalPrompt,
      systemPrompt: settings.systemPrompt,
      imageUrls: [product.imageUrl],
      aspectRatio: "1:1",
    });
    const filename = await saveImage(generation.id, image.buffer, image.contentType);
    await prisma.generation.update({
      where: { id: generation.id },
      data: { status: "done", imageFile: filename, contentType: image.contentType },
    });

    return json({
      generationId: generation.id,
      imageUrl: imageUrlFor(generation.id),
      prompt: shopperPrompt ?? "",
      presetName: preset?.name ?? null,
      surchargeCents: cfg.surchargeCents,
      customizations: customizations.map((item) => ({
        customizationId: item.customizationId,
        type: item.type,
        description: item.description,
        value: item.value,
        feeCents: item.feeCents,
      })),
      totalFeeCents: selection.totalFeeCents,
      optsAttribute: optsAttribute(customizations),
    });
  } catch (error) {
    const isAiError = error instanceof AiServiceError;
    const code = isAiError ? error.code : "INTERNAL";
    const message = isAiError
      ? error.userMessage
      : "We couldn't create that design right now. Please try again.";
    const status = isAiError ? error.status : 502;
    await prisma.generation
      .update({
        where: { id: generation.id },
        data: { status: "failed", error: String((error as Error)?.message ?? error).slice(0, 500) },
      })
      .catch(() => undefined);
    console.error(`[ai-customizer] generation ${generation.id} failed:`, error);
    return jsonError(status, code, message);
  }
}
