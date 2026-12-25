export interface ComposePromptInput {
  template: string;
  shopperPrompt?: string | null;
  presetPrompt?: string | null;
  productTitle?: string | null;
}

export const MAX_FINAL_PROMPT_LENGTH = 900;

/**
 * Build the prompt sent to the image model from the merchant's template, the
 * chosen preset and the shopper's own words.
 */
export function composePrompt({
  template,
  shopperPrompt,
  presetPrompt,
  productTitle,
}: ComposePromptInput): string {
  const detail = [presetPrompt, shopperPrompt]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean)
    .join(". ");

  const base = (template || "").trim() || "{{prompt}}";
  const title = (productTitle || "product").trim() || "product";

  let rendered = base.replaceAll("{{prompt}}", detail).replaceAll("{{product_title}}", title);

  // A template without the placeholder still needs the shopper's request.
  if (!base.includes("{{prompt}}") && detail) {
    rendered = `${rendered}. ${detail}`;
  }

  return rendered.slice(0, MAX_FINAL_PROMPT_LENGTH);
}

/**
 * Clean shopper-entered prompt text: single line breaks collapsed, control
 * characters removed, hard-capped at the merchant's max length.
 * Returns null when the value is not a usable string.
 */
export function sanitizePrompt(input: unknown, maxLength: number): string | null {
  if (typeof input !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const cleaned = input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ");
  const trimmed = cleaned.replace(/\s+/g, " ").trim();
  if (!trimmed) return null;
  return trimmed.slice(0, Math.max(1, Math.min(maxLength, 500)));
}
