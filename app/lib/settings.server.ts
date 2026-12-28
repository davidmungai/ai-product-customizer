import prisma from "../db.server";
import { normalizePresets, parsePresets, serializePresets, type Preset } from "./presets";

export interface SettingsUpdate {
  enabled: boolean;
  buttonLabel: string;
  modalTitle: string;
  modalIntro: string;
  promptTemplate: string;
  systemPrompt: string;
  presets: Preset[];
  maxPromptLength: number;
  hourlyLimit: number;
  monthlyQuota: number;
}

export interface ShopSettings extends SettingsUpdate {
  shop: string;
  /** Cart transform GID while customization fees are active on the shop. */
  cartTransformId: string | null;
}

/** Load settings for a shop, creating the row with defaults on first access. */
export async function getShopSettings(shop: string): Promise<ShopSettings> {
  const row = await prisma.shopSettings.upsert({
    where: { shop },
    update: {},
    create: { shop, presets: "" },
  });
  return {
    shop: row.shop,
    enabled: row.enabled,
    buttonLabel: row.buttonLabel,
    modalTitle: row.modalTitle,
    modalIntro: row.modalIntro,
    promptTemplate: row.promptTemplate,
    systemPrompt: row.systemPrompt,
    presets: parsePresets(row.presets),
    maxPromptLength: row.maxPromptLength,
    hourlyLimit: row.hourlyLimit,
    monthlyQuota: row.monthlyQuota,
    cartTransformId: row.cartTransformId ?? null,
  };
}

export async function saveShopSettings(
  shop: string,
  update: SettingsUpdate,
): Promise<ShopSettings> {
  const data = {
    enabled: update.enabled,
    buttonLabel: update.buttonLabel,
    modalTitle: update.modalTitle,
    modalIntro: update.modalIntro,
    promptTemplate: update.promptTemplate,
    systemPrompt: update.systemPrompt,
    presets: serializePresets(update.presets),
    maxPromptLength: update.maxPromptLength,
    hourlyLimit: update.hourlyLimit,
    monthlyQuota: update.monthlyQuota,
  };
  const row = await prisma.shopSettings.upsert({
    where: { shop },
    update: data,
    create: { shop, ...data },
  });
  return { ...update, shop: row.shop, cartTransformId: row.cartTransformId ?? null };
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function toInt(value: unknown): number | null {
  const n = typeof value === "number" ? value : parseInt(String(value ?? ""), 10);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

export type ValidationResult =
  | { ok: true; data: SettingsUpdate }
  | { ok: false; errors: string[] };

/** Validate the admin settings payload. Never trusts the client. */
export function validateSettingsPayload(input: unknown): ValidationResult {
  const errors: string[] = [];
  if (!input || typeof input !== "object") {
    return { ok: false, errors: ["Invalid settings payload."] };
  }
  const raw = input as Record<string, unknown>;

  const enabled = raw.enabled === true;
  const buttonLabel = str(raw.buttonLabel);
  if (!buttonLabel || buttonLabel.length > 40) {
    errors.push("Button label must be 1 to 40 characters.");
  }

  const modalTitle = str(raw.modalTitle);
  if (!modalTitle || modalTitle.length > 60) {
    errors.push("Modal title must be 1 to 60 characters.");
  }

  const modalIntro = str(raw.modalIntro);
  if (modalIntro.length > 280) {
    errors.push("Intro text must be 280 characters or fewer.");
  }

  const promptTemplate = str(raw.promptTemplate);
  if (promptTemplate.length < 10 || promptTemplate.length > 600) {
    errors.push("Prompt template must be 10 to 600 characters.");
  } else if (!promptTemplate.includes("{{prompt}}")) {
    errors.push("Prompt template must include the {{prompt}} placeholder.");
  }

  const systemPrompt = str(raw.systemPrompt);
  if (systemPrompt.length > 600) {
    errors.push("System prompt must be 600 characters or fewer.");
  }

  const presets = normalizePresets(raw.presets);
  if (presets.length === 0) {
    errors.push("Add at least one style preset.");
  }
  if (Array.isArray(raw.presets) && raw.presets.length > 8) {
    errors.push("You can have at most 8 style presets.");
  }

  const maxPromptLength = toInt(raw.maxPromptLength);
  if (maxPromptLength === null || maxPromptLength < 40 || maxPromptLength > 500) {
    errors.push("Max prompt length must be between 40 and 500 characters.");
  }

  const hourlyLimit = toInt(raw.hourlyLimit);
  if (hourlyLimit === null || hourlyLimit < 1 || hourlyLimit > 50) {
    errors.push("Per-visitor hourly limit must be between 1 and 50.");
  }

  const monthlyQuota = toInt(raw.monthlyQuota);
  if (monthlyQuota === null || monthlyQuota < 5 || monthlyQuota > 5000) {
    errors.push("Monthly quota must be between 5 and 5000.");
  }

  if (errors.length) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      enabled,
      buttonLabel,
      modalTitle,
      modalIntro,
      promptTemplate,
      systemPrompt,
      presets,
      maxPromptLength: maxPromptLength as number,
      hourlyLimit: hourlyLimit as number,
      monthlyQuota: monthlyQuota as number,
    },
  };
}
