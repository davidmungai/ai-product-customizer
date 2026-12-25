export interface Preset {
  id: string;
  name: string;
  emoji: string;
  prompt: string;
}

export const MAX_PRESETS = 8;

export const DEFAULT_PRESETS: Preset[] = [
  {
    id: "studio",
    name: "Studio",
    emoji: "🎬",
    prompt: "Present it on a clean seamless studio backdrop with soft professional lighting",
  },
  {
    id: "lifestyle",
    name: "Lifestyle",
    emoji: "🌿",
    prompt: "Place it in a warm, natural lifestyle setting with soft daylight",
  },
  {
    id: "luxury",
    name: "Luxury",
    emoji: "✨",
    prompt: "Style it as a luxury edition with subtle gold accents and a premium dark backdrop",
  },
  {
    id: "streetwear",
    name: "Streetwear",
    emoji: "🧢",
    prompt: "Give it a bold streetwear look with vivid colors and an urban backdrop",
  },
  {
    id: "vintage",
    name: "Vintage",
    emoji: "📻",
    prompt: "Apply a vintage, retro-inspired treatment with muted warm tones and film grain",
  },
  {
    id: "minimal",
    name: "Minimal",
    emoji: "⚪",
    prompt: "Restyle it in a minimalist, monochrome aesthetic on a plain light background",
  },
];

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24) || "preset"
  );
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/**
 * Validate/normalize a presets array (from admin input or stored JSON).
 * Returns [] when the input is not an array; callers decide about defaults.
 */
export function normalizePresets(input: unknown): Preset[] {
  if (!Array.isArray(input)) return [];
  const used = new Set<string>();
  const out: Preset[] = [];
  for (const raw of input.slice(0, MAX_PRESETS)) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const name = cleanText(item.name, 30);
    const prompt = cleanText(item.prompt, 200);
    if (!name || prompt.length < 5) continue;
    let id = cleanText(item.id, 24).replace(/[^a-zA-Z0-9_-]/g, "") || slugify(name);
    let candidate = id;
    let n = 2;
    while (used.has(candidate)) candidate = `${id}-${n++}`;
    id = candidate;
    used.add(id);
    const emoji = cleanText(item.emoji, 4);
    out.push({ id, name, emoji, prompt });
  }
  return out;
}

/** Parse the stored JSON column; empty/invalid falls back to the built-in presets. */
export function parsePresets(json: string | null | undefined): Preset[] {
  if (!json) return DEFAULT_PRESETS;
  try {
    const parsed = normalizePresets(JSON.parse(json));
    return parsed.length ? parsed : DEFAULT_PRESETS;
  } catch {
    return DEFAULT_PRESETS;
  }
}

export function serializePresets(presets: Preset[]): string {
  return JSON.stringify(normalizePresets(presets));
}
