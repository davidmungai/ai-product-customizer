import prisma from "../db.server";
import type { Preset } from "./presets";
import type { ShopSettings } from "./settings.server";

/**
 * Per-product customization rules.
 *
 * A shop starts with one global config (ShopSettings). For individual products
 * a merchant can override:
 *   - enabled          : customizer on/off for this product
 *   - allowedPresets   : subset of the shop's style presets (empty = all)
 *   - allowFreeform    : whether shoppers may type their own prompt
 *   - surchargeCents   : per-unit fee for customizing this product (0 = free)
 *
 * The storefront widget gets the merged result from /config?productId=…, the
 * /generate route re-validates it, and the cart transform function turns the
 * `_ai_fee` line property into an actual cart fee.
 */

export interface ProductRuleData {
  enabled: boolean;
  allowFreeform: boolean;
  allowedPresetIds: string[];
  surchargeCents: number;
}

export interface EffectiveProductConfig {
  enabled: boolean;
  presets: Preset[];
  allowFreeform: boolean;
  maxPromptLength: number;
  surchargeCents: number;
}

export const MAX_SURCHARGE_CENTS = 100_000; // 1,000.00 in shop currency

export function normalizeProductId(value: unknown): string {
  return String(value ?? "").replace(/[^0-9]/g, "").slice(0, 20);
}

function parseAllowed(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((id) => String(id).trim()).filter(Boolean).slice(0, 8);
  } catch {
    return [];
  }
}

function serializeAllowed(ids: string[]): string {
  const unique = [...new Set(ids.map((id) => String(id).trim()).filter(Boolean))].slice(0, 8);
  return unique.length ? JSON.stringify(unique) : "";
}

export type RuleValidation =
  | { ok: true; data: ProductRuleData }
  | { ok: false; errors: string[] };

export function validateProductRulePayload(raw: unknown): RuleValidation {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object") return { ok: false, errors: ["Invalid rule payload."] };
  const input = raw as Record<string, unknown>;

  const enabled = input.enabled !== false;
  const allowFreeform = input.allowFreeform !== false;

  let allowedPresetIds: string[] = [];
  if (Array.isArray(input.allowedPresetIds)) {
    allowedPresetIds = input.allowedPresetIds.map((id) => String(id).trim()).filter(Boolean);
  }

  const surcharge = Number(input.surchargeCents ?? 0);
  if (!Number.isFinite(surcharge) || surcharge < 0 || surcharge > MAX_SURCHARGE_CENTS) {
    errors.push(`Customization fee must be between 0 and ${(MAX_SURCHARGE_CENTS / 100).toFixed(2)}.`);
  }
  // NOTE: an empty allowedPresetIds list means "all shop presets are allowed", so
  // allowFreeform: false with no explicit styles ticked is valid — don't reject it.

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    data: {
      enabled,
      allowFreeform,
      allowedPresetIds,
      surchargeCents: Math.round(surcharge),
    },
  };
}

/** Merge shop settings with a product's rule (or null when the product has none). */
export function effectiveProductConfig(
  settings: ShopSettings,
  rule: { enabled: boolean; allowFreeform: boolean; allowedPresets: string; surchargeCents: number } | null,
): EffectiveProductConfig {
  const base: EffectiveProductConfig = {
    enabled: settings.enabled,
    presets: settings.presets,
    allowFreeform: true,
    maxPromptLength: settings.maxPromptLength,
    surchargeCents: 0,
  };
  if (!rule) return base;

  const allowed = parseAllowed(rule.allowedPresets);
  const presets = allowed.length
    ? settings.presets.filter((preset) => allowed.includes(preset.id))
    : settings.presets;
  const allowFreeform = Boolean(rule.allowFreeform);

  // Nothing to offer (no styles and no free text) = treat as disabled.
  const offerable = presets.length > 0 || allowFreeform;

  return {
    enabled: base.enabled && rule.enabled && offerable,
    presets,
    allowFreeform,
    maxPromptLength: settings.maxPromptLength,
    surchargeCents: Math.max(0, Math.round(rule.surchargeCents || 0)),
  };
}

export async function getProductRule(shop: string, productId: string) {
  const pid = normalizeProductId(productId);
  if (!pid) return null;
  return prisma.productRule.findUnique({ where: { shop_productId: { shop, productId: pid } } });
}

export async function listProductRules(shop: string) {
  const rows = await prisma.productRule.findMany({ where: { shop }, orderBy: { updatedAt: "desc" } });
  const map = new Map<string, (typeof rows)[number]>();
  for (const row of rows) map.set(row.productId, row);
  return map;
}

export function ruleToData(row: {
  enabled: boolean;
  allowFreeform: boolean;
  allowedPresets: string;
  surchargeCents: number;
} | null): ProductRuleData {
  if (!row) {
    return { enabled: true, allowFreeform: true, allowedPresetIds: [], surchargeCents: 0 };
  }
  return {
    enabled: row.enabled,
    allowFreeform: row.allowFreeform,
    allowedPresetIds: parseAllowed(row.allowedPresets),
    surchargeCents: row.surchargeCents,
  };
}

export async function saveProductRule(shop: string, productId: string, data: ProductRuleData) {
  const pid = normalizeProductId(productId);
  if (!pid) throw new Error("Invalid product id");
  return prisma.productRule.upsert({
    where: { shop_productId: { shop, productId: pid } },
    create: {
      shop,
      productId: pid,
      enabled: data.enabled,
      allowFreeform: data.allowFreeform,
      allowedPresets: serializeAllowed(data.allowedPresetIds),
      surchargeCents: data.surchargeCents,
    },
    update: {
      enabled: data.enabled,
      allowFreeform: data.allowFreeform,
      allowedPresets: serializeAllowed(data.allowedPresetIds),
      surchargeCents: data.surchargeCents,
    },
  });
}

export async function resetProductRule(shop: string, productId: string) {
  const pid = normalizeProductId(productId);
  if (!pid) return;
  await prisma.productRule.deleteMany({ where: { shop, productId: pid } });
}

/** Does any product rule charge a fee? (Used to decide whether fees exist to charge.) */
export async function shopHasFees(shop: string): Promise<boolean> {
  const row = await prisma.productRule.findFirst({
    where: { shop, surchargeCents: { gt: 0 } },
    select: { id: true },
  });
  return Boolean(row);
}
