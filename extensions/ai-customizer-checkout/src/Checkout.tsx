import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import {
  useApplyCartLinesChange,
  useCartLineTarget,
  useInstructions,
  useShop,
} from "@shopify/ui-extensions/checkout/preact";

/**
 * Checkout surface: "Customize with AI" under every cart line item.
 *
 * Built with the 2025-10 checkout UI extension SDK (Preact + web components).
 * Generation goes through the app proxy; the resulting design is written onto
 * the cart line as attributes (line item properties on the order):
 *   AI Design   - human readable summary (preset + prompt)
 *   AI Preview  - public URL of the generated image (storefront app proxy)
 *   _ai_gen     - generation id, used by the orders/create webhook
 */

interface WidgetConfig {
  enabled: boolean;
  buttonLabel: string;
  modalTitle: string;
  modalIntro: string;
  maxPromptLength: number;
  allowFreeform?: boolean;
  surcharge?: { cents: number; currency: string | null };
  presets: Array<{ id: string; name: string; emoji: string }>;
}

interface GenerationResult {
  generationId: string;
  imageUrl: string;
  prompt: string;
  presetName: string | null;
}

const AI_ATTRIBUTE_KEYS = ["AI Design", "AI Preview", "_ai_gen"];
const PROXY_PATH = "/apps/ai-customizer";

/** Config is per product (rules may differ per product); cached per product id. */
const configCache = new Map<string, Promise<WidgetConfig | null>>();

function loadConfig(baseUrl: string, productId: string): Promise<WidgetConfig | null> {
  const key = `${baseUrl}::${productId}`;
  const cached = configCache.get(key);
  if (cached) return cached;
  const request = fetch(
    `${baseUrl}/config${productId ? `?productId=${encodeURIComponent(productId)}` : ""}`,
    { headers: { Accept: "application/json" } },
  )
    .then(async (response) => (response.ok ? ((await response.json()) as WidgetConfig) : null))
    .catch(() => null);
  configCache.set(key, request);
  return request;
}

function formatMoney(cents: number, currency: string | null): string {
  const amount = (Number(cents) || 0) / 100;
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: currency || "USD" }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency || ""}`.trim();
  }
}

function designLabel(result: GenerationResult): string {
  const parts: string[] = [];
  if (result.presetName) parts.push(result.presetName);
  if (result.prompt) parts.push(result.prompt);
  return (parts.join(": ") || "Custom AI design").slice(0, 200);
}

function pingAdded(baseUrl: string, generationId: string): void {
  fetch(`${baseUrl}/added`, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=UTF-8" },
    body: JSON.stringify({ generationId }),
  }).catch(() => undefined);
}

function LineCustomizer() {
  const shop = useShop();
  const line = useCartLineTarget();
  const instructions = useInstructions();
  const applyCartLinesChange = useApplyCartLinesChange();

  const baseUrl = useMemo(() => `https://${shop.myshopifyDomain}${PROXY_PATH}`, [shop.myshopifyDomain]);
  const storefrontOrigin = useMemo(() => `https://${shop.myshopifyDomain}`, [shop.myshopifyDomain]);

  const [config, setConfig] = useState<WidgetConfig | null>(null);
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [presetId, setPresetId] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GenerationResult | null>(null);
  const [saved, setSaved] = useState(false);

  const merchandise = line.merchandise;
  const productId = merchandise.product?.id?.split("/").pop() ?? "";
  const variantId = merchandise.id.split("/").pop() ?? "";

  useEffect(() => {
    let cancelled = false;
    loadConfig(baseUrl, productId).then((loaded) => {
      if (!cancelled) setConfig(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [baseUrl, productId]);

  const existingDesign = line.attributes.find((attribute) => attribute.key === "AI Design");
  const canUpdate = instructions.lines.canUpdateCartLine;

  const generate = useCallback(async () => {
    if (generating) return;
    const freeformOn = config?.allowFreeform !== false;
    if ((!freeformOn || !prompt.trim()) && !presetId) {
      setError(freeformOn ? "Describe your design or pick a style." : "Pick a style to continue.");
      return;
    }
    setError(null);
    setGenerating(true);
    try {
      // text/plain keeps this a CORS "simple request" (no preflight).
      const response = await fetch(`${baseUrl}/generate`, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8", Accept: "application/json" },
        body: JSON.stringify({
          productId,
          variantId,
          prompt: freeformOn ? prompt.trim() : "",
          presetId: presetId ?? undefined,
          surface: "checkout",
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        generationId?: string;
        imageUrl?: string;
        prompt?: string;
        presetName?: string | null;
        error?: { message?: string };
      };
      if (!response.ok || !payload.generationId || !payload.imageUrl) {
        setError(payload.error?.message || "Something went wrong. Please try again.");
        return;
      }
      setResult({
        generationId: payload.generationId,
        imageUrl: payload.imageUrl,
        prompt: payload.prompt ?? "",
        presetName: payload.presetName ?? null,
      });
      setSaved(false);
    } catch {
      setError("Network problem. Check your connection and try again.");
    } finally {
      setGenerating(false);
    }
  }, [baseUrl, config, generating, presetId, productId, prompt, variantId]);

  const applyDesign = useCallback(async () => {
    if (!result || applying) return;
    setApplying(true);
    setError(null);
    try {
      const preserved = line.attributes
        .filter((attribute) => !AI_ATTRIBUTE_KEYS.includes(attribute.key))
        .map((attribute) => ({ key: attribute.key, value: attribute.value }));
      const changeResult = await applyCartLinesChange({
        type: "updateCartLine",
        id: line.id,
        attributes: [
          ...preserved,
          { key: "AI Design", value: designLabel(result) },
          { key: "AI Preview", value: `${storefrontOrigin}${result.imageUrl}` },
          { key: "_ai_gen", value: result.generationId },
        ],
      });
      if (changeResult.type === "error") {
        setError("We couldn't save the design to this item. Please try again.");
        return;
      }
      pingAdded(baseUrl, result.generationId);
      setSaved(true);
      setOpen(false);
      setResult(null);
      setPrompt("");
      setPresetId(null);
    } catch {
      setError("We couldn't save the design to this item. Please try again.");
    } finally {
      setApplying(false);
    }
  }, [
    applyCartLinesChange,
    applying,
    baseUrl,
    line.attributes,
    line.id,
    result,
    storefrontOrigin,
  ]);

  if (!config || !config.enabled || !canUpdate) {
    return null;
  }

  const title = config.modalTitle || "Design it your way";
  const label = config.buttonLabel || "Customize with AI";
  const maxLength = config.maxPromptLength || 280;

  // Collapsed state: one compact trigger under the line item.
  if (!open) {
    return (
      <s-stack direction="block" gap="small">
        {saved && !existingDesign && (
          <s-text type="strong" tone="success">
            AI design applied
          </s-text>
        )}
        {existingDesign && <s-text color="subdued">AI design: {existingDesign.value}</s-text>}
        <s-stack direction="inline" gap="small">
          <s-button variant="secondary" onClick={() => setOpen(true)}>
            {existingDesign ? "Edit AI design" : `✨ ${label}`}
          </s-button>
        </s-stack>
      </s-stack>
    );
  }

  return (
    <s-stack
      direction="block"
      gap="base"
      padding="base"
      border="base"
      borderRadius="base"
      background="subdued"
    >
      <s-heading>{title}</s-heading>
      {config.modalIntro ? <s-text color="subdued">{config.modalIntro}</s-text> : null}

      {!result && (
        <>
          {config.presets.length > 0 && (
            <s-stack direction="block" gap="small">
              <s-text type="strong">Pick a style</s-text>
              <s-stack direction="inline" gap="small">
                {config.presets.map((preset) => (
                  <s-button
                    key={preset.id}
                    variant={presetId === preset.id ? "primary" : "secondary"}
                    disabled={generating}
                    onClick={() => {
                      setPresetId(presetId === preset.id ? null : preset.id);
                      setError(null);
                    }}
                  >
                    {`${preset.emoji || "✨"} ${preset.name}`}
                  </s-button>
                ))}
              </s-stack>
            </s-stack>
          )}

          {config.surcharge && config.surcharge.cents > 0 ? (
            <s-text type="strong">
              {`AI customization fee: ${formatMoney(config.surcharge.cents, config.surcharge.currency)} per item`}
            </s-text>
          ) : null}

          {config.allowFreeform !== false && (
            <s-text-area
              label="Or describe your design"
              value={prompt}
              rows={3}
              maxLength={maxLength}
              disabled={generating}
              placeholder="e.g. Deep forest green with a gold crest on the chest"
              onChange={(event: Event) => {
                const target = event.currentTarget as HTMLTextAreaElement | HTMLInputElement | null;
                setPrompt(String(target?.value ?? ""));
                setError(null);
              }}
            />
          )}

          {error && (
            <s-banner tone="critical" heading="Couldn't create that design">
              {error}
            </s-banner>
          )}

          <s-stack direction="inline" gap="small">
            <s-button variant="primary" loading={generating} onClick={generate}>
              Generate design
            </s-button>
            <s-button
              variant="secondary"
              disabled={generating}
              onClick={() => {
                setOpen(false);
                setError(null);
              }}
            >
              Cancel
            </s-button>
          </s-stack>
        </>
      )}

      {result && (
        <>
          <s-image
            src={`${storefrontOrigin}${result.imageUrl}`}
            alt="Your AI design preview"
            borderRadius="base"
            objectFit="contain"
            loading="lazy"
          />
          <s-text color="subdued">
            {[result.presetName, result.prompt].filter(Boolean).join(" · ") || "Your custom design"}
          </s-text>

          {error && (
            <s-banner tone="critical" heading="Couldn't apply the design">
              {error}
            </s-banner>
          )}

          <s-stack direction="inline" gap="small">
            <s-button variant="primary" loading={applying} onClick={applyDesign}>
              Apply design to this item
            </s-button>
            <s-button
              variant="secondary"
              disabled={applying}
              onClick={() => {
                setResult(null);
                setError(null);
              }}
            >
              Try another
            </s-button>
          </s-stack>
        </>
      )}

      {!result && (
        <s-text color="subdued">
          Your design is generated before you pay and saved on this item.
          {existingDesign ? " Applying a new design replaces the current one." : ""}
        </s-text>
      )}
    </s-stack>
  );
}

export default function () {
  render(<LineCustomizer />, document.body);
}
