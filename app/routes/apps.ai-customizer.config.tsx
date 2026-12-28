import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { getShopSettings } from "../lib/settings.server";
import { json } from "../lib/http.server";
import {
  effectiveProductConfig,
  getProductRule,
  normalizeProductId,
} from "../lib/productrule.server";
import type { AdminGraphql } from "../lib/product.server";
import { listCustomizations } from "../lib/customizations.server";

/**
 * App proxy: GET /apps/ai-customizer/config[?productId=123]
 *
 * Public storefront config for the widget (labels, presets, limits, per-product
 * rules and the optional customization surcharge). No secrets, no prompts, no
 * other shops' data. The widget sends ?productId= for per-product overrides.
 */

const currencyCache = new Map<string, { code: string; at: number }>();

async function shopCurrency(shop: string, admin: AdminGraphql | null | undefined): Promise<string> {
  const cached = currencyCache.get(shop);
  if (cached && Date.now() - cached.at < 24 * 60 * 60 * 1000) return cached.code;
  let code = "USD";
  if (admin) {
    try {
      const response = await admin.graphql(`#graphql
          query AiCustomizerShopCurrency { shop { currencyCode } }`);
      const payload = (await response.json()) as { data?: { shop?: { currencyCode?: string } } };
      code = payload.data?.shop?.currencyCode || code;
    } catch {
      /* keep fallback */
    }
  }
  currencyCache.set(shop, { code, at: Date.now() });
  return code;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { session, admin } = await authenticate.public.appProxy(request);
  if (!session?.shop) {
    return json({ enabled: false }, { status: 401 });
  }
  const shop = session.shop;
  const settings = await getShopSettings(shop);

  const url = new URL(request.url);
  const productId = normalizeProductId(url.searchParams.get("productId"));
  const rule = productId ? await getProductRule(shop, productId) : null;
  const cfg = effectiveProductConfig(settings, rule);

  // Product customizations (color, size, engraving…) with their fees.
  const customizations = productId ? await listCustomizations(shop, productId) : [];
  const hasOptionFees = customizations.some((c) => c.feeCents > 0);

  const currency =
    cfg.surchargeCents > 0 || hasOptionFees
      ? await shopCurrency(shop, admin as unknown as AdminGraphql | null)
      : null;

  return json({
    enabled: cfg.enabled,
    buttonLabel: settings.buttonLabel,
    modalTitle: settings.modalTitle,
    modalIntro: settings.modalIntro,
    maxPromptLength: cfg.maxPromptLength,
    allowFreeform: cfg.allowFreeform,
    surcharge: { cents: cfg.surchargeCents, currency },
    presets: cfg.presets.map((preset) => ({
      id: preset.id,
      name: preset.name,
      emoji: preset.emoji,
    })),
    customizations: customizations.map((c) => ({
      id: c.id,
      type: c.type,
      description: c.description,
      required: c.required,
      feeCents: c.feeCents,
      inputMode: c.inputMode,
      choices: c.choices,
    })),
  });
}
