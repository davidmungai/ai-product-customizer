import prisma from "../db.server";

/**
 * Per-product customizations (color, size, engraving…).
 *
 * Each customization is defined by the merchant with a `type` ("Color",
 * "Size", "Engraving"), a `description` (what it is — shown to the shopper and
 * sent to the AI model), and an optional per-unit `feeCents`. The shopper
 * supplies a `value` for each; the chosen values + descriptions go into the AI
 * prompt and the fee is charged through the cart transform, priced from the
 * product metafield `$app.fee_table` (never from a client-supplied amount).
 */

export interface CustomizationData {
  id: string;
  type: string;
  description: string;
  required: boolean;
  feeCents: number;
  /** "free" = shopper types the value; "options" = shopper picks one of `choices`. */
  inputMode: "free" | "options";
  choices: string[];
  sortOrder: number;
}

export interface CustomizationInput {
  type: string;
  description: string;
  required: boolean;
  feeCents: number;
  inputMode: "free" | "options";
  choices: string[];
}

export interface ResolvedCustomization {
  customizationId: string;
  type: string;
  description: string;
  value: string;
  feeCents: number;
}

const MAX_PER_PRODUCT = 12;
const MAX_TYPE = 30;
const MAX_DESCRIPTION = 200;
const MAX_VALUE = 80;
const MAX_FEE_CENTS = 1_000_000;

type Row = {
  id: string;
  type: string;
  description: string;
  required: boolean;
  feeCents: number;
  inputMode: string;
  choices: string;
  sortOrder: number;
};

export function parseChoices(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((c) => (typeof c === "string" ? c.trim() : ""))
      .filter((c) => c.length > 0)
      .slice(0, 12);
  } catch {
    return [];
  }
}

export function toCustomizationData(row: Row): CustomizationData {
  return {
    id: row.id,
    type: row.type,
    description: row.description,
    required: row.required,
    feeCents: row.feeCents,
    inputMode: row.inputMode === "options" ? "options" : "free",
    choices: parseChoices(row.choices),
    sortOrder: row.sortOrder,
  };
}

/** Customizations for one product, in the merchant's order. */
export async function listCustomizations(
  shop: string,
  productId: string,
): Promise<CustomizationData[]> {
  const rows = await prisma.customizationOption.findMany({
    where: { shop, productId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(toCustomizationData);
}

/** All customizations for a shop, grouped by productId. */
export async function listAllCustomizations(
  shop: string,
): Promise<Map<string, CustomizationData[]>> {
  const rows = await prisma.customizationOption.findMany({
    where: { shop },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  const map = new Map<string, CustomizationData[]>();
  for (const row of rows) {
    const list = map.get(row.productId) ?? [];
    list.push(toCustomizationData(row));
    map.set(row.productId, list);
  }
  return map;
}

export async function countCustomizations(shop: string, productId: string): Promise<number> {
  return prisma.customizationOption.count({ where: { shop, productId } });
}

export type CustomizationValidation =
  | { ok: true; data: CustomizationInput }
  | { ok: false; errors: string[] };

export function validateCustomizationInput(raw: unknown): CustomizationValidation {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object") {
    return { ok: false, errors: ["Invalid customization payload."] };
  }
  const input = raw as Record<string, unknown>;

  const type = typeof input.type === "string" ? input.type.trim() : "";
  if (!type || type.length > MAX_TYPE) {
    errors.push(`Customization type (e.g. Color, Size) must be 1 to ${MAX_TYPE} characters.`);
  }

  const description = typeof input.description === "string" ? input.description.trim() : "";
  if (!description || description.length > MAX_DESCRIPTION) {
    errors.push(`Description must be 1 to ${MAX_DESCRIPTION} characters.`);
  }

  const feeCents = Math.round(Number(input.feeCents ?? 0));
  if (!Number.isFinite(feeCents) || feeCents < 0 || feeCents > MAX_FEE_CENTS) {
    errors.push("Fee must be a positive amount (or 0 for free).");
  }

  const inputMode: "free" | "options" = input.inputMode === "options" ? "options" : "free";
  let choices: string[] = [];
  if (inputMode === "options") {
    const rawChoices = Array.isArray(input.choices) ? input.choices : [];
    const seen = new Set<string>();
    for (const item of rawChoices) {
      const label = typeof item === "string" ? item.trim() : "";
      if (!label) continue;
      const key = label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      choices.push(label);
    }
    if (choices.length === 0) errors.push("Add at least one option (e.g. Red, Green, Blue).");
    if (choices.length > 12) choices = choices.slice(0, 12);
    for (const c of choices) {
      if (c.length > MAX_TYPE) errors.push(`Option "${c.slice(0, 12)}…" is too long (max ${MAX_TYPE} chars).`);
    }
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    data: {
      type,
      description,
      required: input.required === true,
      feeCents,
      inputMode,
      choices,
    },
  };
}

export async function createCustomization(
  shop: string,
  productId: string,
  input: CustomizationInput,
): Promise<CustomizationData> {
  const count = await countCustomizations(shop, productId);
  const row = await prisma.customizationOption.create({
    data: {
      shop,
      productId,
      type: input.type,
      description: input.description,
      required: input.required,
      feeCents: input.feeCents,
      inputMode: input.inputMode,
      choices: JSON.stringify(input.choices),
      sortOrder: count,
    },
  });
  return toCustomizationData(row);
}

export async function updateCustomization(
  shop: string,
  id: string,
  input: CustomizationInput,
): Promise<boolean> {
  const existing = await prisma.customizationOption.findFirst({ where: { id, shop } });
  if (!existing) return false;
  await prisma.customizationOption.update({
    where: { id },
    data: {
      type: input.type,
      description: input.description,
      required: input.required,
      feeCents: input.feeCents,
      inputMode: input.inputMode,
      choices: JSON.stringify(input.choices),
    },
  });
  return true;
}

export async function deleteCustomization(shop: string, id: string): Promise<void> {
  await prisma.customizationOption.deleteMany({ where: { id, shop } });
}

/**
 * Fee table written to the product metafield so the cart transform can price a
 * line: `{ [customizationId]: feeCents }`.
 */
export function feeTable(customizations: CustomizationData[]): Record<string, number> {
  const table: Record<string, number> = {};
  for (const c of customizations) table[c.id] = c.feeCents;
  return table;
}

export type SelectionResult =
  | { ok: true; items: ResolvedCustomization[]; totalFeeCents: number }
  | { ok: false; errors: string[] };

/**
 * Validate and price a shopper's customization values. Never trusts the
 * client: unknown ids are rejected, required customizations must be filled,
 * fees come from the stored definitions.
 */
export function resolveSelection(customizations: CustomizationData[], raw: unknown): SelectionResult {
  const errors: string[] = [];
  const values = new Map<string, string>();

  if (raw !== undefined && raw !== null) {
    if (!Array.isArray(raw)) return { ok: false, errors: ["Invalid customizations."] };
    for (const entry of raw) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Record<string, unknown>;
      const id = typeof e.customizationId === "string" ? e.customizationId.trim() : "";
      if (!id) continue;
      const value = typeof e.value === "string" ? e.value.replace(/\s+/g, " ").trim() : "";
      if (value) values.set(id, value.slice(0, MAX_VALUE));
    }
  }

  const known = new Set(customizations.map((c) => c.id));
  for (const id of values.keys()) {
    if (!known.has(id)) errors.push("Unknown customization.");
  }

  const items: ResolvedCustomization[] = [];
  for (const c of customizations) {
    const value = values.get(c.id);
    if (!value) {
      if (c.required) errors.push(`${c.type} is required.`);
      continue;
    }
    if (c.inputMode === "options") {
      // The shopper must pick one of the merchant's defined options.
      const match = c.choices.find((choice) => choice.toLowerCase() === value.toLowerCase());
      if (!match) {
        errors.push(`Pick a valid ${c.type.toLowerCase()} option.`);
        continue;
      }
      items.push({
        customizationId: c.id,
        type: c.type,
        description: c.description,
        value: match,
        feeCents: c.feeCents,
      });
      continue;
    }
    items.push({
      customizationId: c.id,
      type: c.type,
      description: c.description,
      value,
      feeCents: c.feeCents,
    });
  }

  if (errors.length) return { ok: false, errors };
  const totalFeeCents = items.reduce((sum, item) => sum + item.feeCents, 0);
  return { ok: true, items, totalFeeCents };
}

/** Prompt line for the AI: "Color: Navy blue (the frame colour); Engraving: ALEX (up to 12 chars)". */
export function customizationPrompt(items: ResolvedCustomization[]): string {
  return items
    .map((item) => `${item.type}: ${item.value}${item.description ? ` (${item.description})` : ""}`)
    .join("; ");
}

/** Compact `_ai_opts` line property the cart transform prices from: `[{ o, v }]`. */
export function optsAttribute(items: ResolvedCustomization[]): string {
  return JSON.stringify(items.map((item) => ({ o: item.customizationId, v: item.value })));
}
