import prisma from "../db.server";
import type { ShopSettings } from "./settings.server";

/**
 * Per-product customization rules.
 *
 * A shop starts with one global config (ShopSettings). For individual products
 * a merchant can override:
 *   - enabled          : customizer on/off for this product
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
  surchargeCents: number;
}

export interface EffectiveProductConfig {
  enabled: boolean;
  allowFreeform: boolean;
  maxPromptLength: number;
  surchargeCents: number;
}

export const MAX_SURCHARGE_CENTS = 100_000; // 1,000.00 in shop currency

export function normalizeProductId(value: unknown): string {
  return String(value ?? "").replace(/[^0-9]/g, "").slice(0, 20);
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

  const surcharge = Number(input.surchargeCents ?? 0);
  if (!Number.isFinite(surcharge) || surcharge < 0 || surcharge > MAX_SURCHARGE_CENTS) {
    errors.push(`Customization fee must be between 0 and ${(MAX_SURCHARGE_CENTS / 100).toFixed(2)}.`);
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    data: {
      enabled,
      allowFreeform,
      surchargeCents: Math.round(surcharge),
    },
  };
}

/** Merge shop settings with a product's rule (or null when the product has none). */
export function effectiveProductConfig(
  settings: ShopSettings,
  rule: { enabled: boolean; allowFreeform: boolean; surchargeCents: number } | null,
): EffectiveProductConfig {
  const base: EffectiveProductConfig = {
    enabled: settings.enabled,
    allowFreeform: true,
    maxPromptLength: settings.maxPromptLength,
    surchargeCents: 0,
  };
  if (!rule) return base;

  return {
    enabled: base.enabled && rule.enabled,
    allowFreeform: Boolean(rule.allowFreeform),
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
  surchargeCents: number;
} | null): ProductRuleData {
  if (!row) {
    return { enabled: true, allowFreeform: true, surchargeCents: 0 };
  }
  return {
    enabled: row.enabled,
    allowFreeform: row.allowFreeform,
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
      surchargeCents: data.surchargeCents,
    },
    update: {
      enabled: data.enabled,
      allowFreeform: data.allowFreeform,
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
