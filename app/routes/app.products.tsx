import { useEffect, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import { getShopSettings } from "../lib/settings.server";
import {
  listProductRules,
  normalizeProductId,
  resetProductRule,
  ruleToData,
  saveProductRule,
  validateProductRulePayload,
  type ProductRuleData,
} from "../lib/productrule.server";
import { disableFees, enableFees, syncFeeMetafield, syncOptionFeeTable } from "../lib/fees.server";
import type { AdminGraphql } from "../lib/product.server";
import {
  countCustomizations,
  createCustomization,
  deleteCustomization,
  listAllCustomizations,
  updateCustomization,
  validateCustomizationInput,
  type CustomizationData,
} from "../lib/customizations.server";

interface AdminProduct {
  id: string;
  title: string;
  image: string | null;
  rule: ProductRuleData;
  customizations: CustomizationData[];
}

interface PresetOption {
  id: string;
  name: string;
  emoji: string;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;

  const settings = await getShopSettings(shop);
  const rules = await listProductRules(shop);
  const customizationsByProduct = await listAllCustomizations(shop);

  let products: AdminProduct[] = [];
  let currency = "USD";
  try {
    const response = await admin.graphql(
      `#graphql
        query AiCustomizerProductsForRules {
          shop { currencyCode }
          products(first: 50, sortKey: TITLE) {
            nodes {
              id
              title
              featuredMedia { preview { image { url(transform: { maxWidth: 96, maxHeight: 96 }) } } }
            }
          }
        }`,
    );
    const payload = (await response.json()) as {
      data?: {
        shop?: { currencyCode?: string };
        products?: {
          nodes?: Array<{
            id: string;
            title: string;
            featuredMedia?: { preview?: { image?: { url?: string } } } | null;
          }>;
        };
      };
    };
    currency = payload.data?.shop?.currencyCode || currency;
    products = (payload.data?.products?.nodes ?? []).map((node) => {
      const id = normalizeProductId(node.id);
      return {
        id,
        title: node.title,
        image: node.featuredMedia?.preview?.image?.url ?? null,
        rule: ruleToData(rules.get(id) ?? null),
        customizations: customizationsByProduct.get(id) ?? [],
      };
    });
  } catch (error) {
    console.error("[ai-customizer] product list failed:", error instanceof Error ? error.message : error);
  }

  return {
    products,
    currency,
    presets: settings.presets.map((preset) => ({ id: preset.id, name: preset.name, emoji: preset.emoji })),
    feesActive: Boolean(settings.cartTransformId),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");

  if (intent === "toggleFees") {
    const enable = String(form.get("enable") ?? "") === "1";
    const result = enable
      ? await enableFees(admin as unknown as AdminGraphql, shop)
      : await disableFees(admin as unknown as AdminGraphql, shop);
    return { ok: result.ok, error: result.error ?? "" };
  }

  if (intent === "resetRule") {
    const productId = normalizeProductId(form.get("productId"));
    await resetProductRule(shop, productId);
    await syncFeeMetafield(admin as unknown as AdminGraphql, productId, 0);
    return { ok: true, error: "" };
  }

  if (intent === "saveRule") {
    const productId = normalizeProductId(form.get("productId"));
    if (!productId) return { ok: false, error: "Missing product." };
    let raw: unknown = null;
    try {
      raw = JSON.parse(String(form.get("payload") ?? ""));
    } catch {
      return { ok: false, error: "Invalid rule payload." };
    }
    const validated = validateProductRulePayload(raw);
    if (!validated.ok) return { ok: false, error: validated.errors[0] ?? "Invalid rule." };
    await saveProductRule(shop, productId, validated.data);
    // The cart transform function reads the fee from this product metafield.
    await syncFeeMetafield(admin as unknown as AdminGraphql, productId, validated.data.enabled ? validated.data.surchargeCents : 0);
    return { ok: true, error: "" };
  }

  if (intent === "saveCustomization") {
    const productId = normalizeProductId(form.get("productId"));
    if (!productId) return { ok: false, error: "Missing product." };
    let raw: unknown = null;
    try {
      raw = JSON.parse(String(form.get("payload") ?? ""));
    } catch {
      return { ok: false, error: "Invalid customization payload." };
    }
    const validated = validateCustomizationInput(raw);
    if (!validated.ok) return { ok: false, error: validated.errors[0] ?? "Invalid customization." };

    const customizationId = String(form.get("customizationId") ?? "");
    if (customizationId) {
      const updated = await updateCustomization(shop, customizationId, validated.data);
      if (!updated) return { ok: false, error: "Customization not found." };
    } else {
      const count = await countCustomizations(shop, productId);
      if (count >= 12) return { ok: false, error: "You can add up to 12 customizations per product." };
      await createCustomization(shop, productId, validated.data);
    }
    await syncOptionFeeTable(admin as unknown as AdminGraphql, shop, productId);
    return { ok: true, error: "" };
  }

  if (intent === "deleteCustomization") {
    const productId = normalizeProductId(form.get("productId"));
    const customizationId = String(form.get("customizationId") ?? "");
    await deleteCustomization(shop, customizationId);
    await syncOptionFeeTable(admin as unknown as AdminGraphql, shop, productId);
    return { ok: true, error: "" };
  }

  return { ok: false, error: "Unknown action." };
};

function ProductRuleCard({
  product,
  presets,
  currency,
}: {
  product: AdminProduct;
  presets: PresetOption[];
  currency: string;
}) {
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const [enabled, setEnabled] = useState(product.rule.enabled);
  const [allowFreeform, setAllowFreeform] = useState(product.rule.allowFreeform);
  const [allowed, setAllowed] = useState<string[]>(product.rule.allowedPresetIds);
  const [fee, setFee] = useState(
    product.rule.surchargeCents > 0 ? (product.rule.surchargeCents / 100).toFixed(2) : "",
  );

  const saving = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) {
      shopify.toast.show("Product settings saved");
    }
  }, [fetcher.state, fetcher.data, shopify]);

  const togglePreset = (id: string, checked: boolean) => {
    setAllowed((prev) => {
      const next = checked ? [...prev, id] : prev.filter((item) => item !== id);
      return [...new Set(next)];
    });
  };

  const submitRule = (next: {
    enabled?: boolean;
    allowFreeform?: boolean;
    allowed?: string[];
  }) => {
    const cents = Math.round((Number(fee) || 0) * 100);
    fetcher.submit(
      {
        intent: "saveRule",
        productId: product.id,
        payload: JSON.stringify({
          enabled: next.enabled ?? enabled,
          allowFreeform: next.allowFreeform ?? allowFreeform,
          allowedPresetIds: next.allowed ?? allowed,
          surchargeCents: cents,
        }),
      },
      { method: "POST" },
    );
  };

  const save = () => submitRule({});

  const reset = () => {
    fetcher.submit({ intent: "resetRule", productId: product.id }, { method: "POST" });
  };

  return (
    <s-box padding="base" borderWidth="base" borderRadius="base">
      <s-stack direction="block" gap="base">
        <s-stack direction="inline" gap="base" alignItems="center">
          {product.image ? (
            <img
              src={product.image}
              alt=""
              width={48}
              height={48}
              style={{ borderRadius: 6, objectFit: "cover" }}
            />
          ) : null}
          <s-heading>{product.title}</s-heading>
        </s-stack>

        {fetcher.data && fetcher.data.ok === false && fetcher.data.error ? (
          <s-banner tone="critical" heading="Couldn't save">
            <s-paragraph>{fetcher.data.error}</s-paragraph>
          </s-banner>
        ) : null}

        <s-switch
          label="Allow AI customization on this product"
          checked={enabled}
          onChange={(event) => {
            const next = Boolean(event.currentTarget.checked);
            setEnabled(next);
            submitRule({ enabled: next });
          }}
        />
        <s-switch
          label="Let shoppers describe their own design (free text)"
          checked={allowFreeform}
          onChange={(event) => {
            const next = Boolean(event.currentTarget.checked);
            setAllowFreeform(next);
            submitRule({ allowFreeform: next });
          }}
        />

        <s-paragraph>
          Styles shoppers can pick. Leave all unchecked to allow every style preset.
        </s-paragraph>
        <s-stack direction="inline" gap="base">
          {presets.map((preset) => (
            <s-checkbox
              key={preset.id}
              label={`${preset.emoji} ${preset.name}`}
              checked={allowed.includes(preset.id)}
              onChange={(event) => {
                const checked = Boolean(event.currentTarget.checked);
                const next = checked
                  ? [...new Set([...allowed, preset.id])]
                  : allowed.filter((item) => item !== preset.id);
                setAllowed(next);
                submitRule({ allowed: next });
              }}
            />
          ))}
        </s-stack>

        <s-text-field
          label={`Customization fee per item (${currency})`}
          value={fee}
          placeholder="0.00"
          details="Leave empty or 0 for free customization. Charged at checkout through the AI customization fee cart transform."
          onChange={(event) => setFee(event.currentTarget.value ?? "")}
        />

        <s-stack direction="inline" gap="base">
          <s-button onClick={save} {...(saving ? { loading: true } : {})}>
            Save
          </s-button>
          <s-button variant="tertiary" onClick={reset}>
            Reset to shop defaults
          </s-button>
        </s-stack>

        <CustomizationEditor
          productId={product.id}
          customizations={product.customizations}
          currency={currency}
        />
      </s-stack>
    </s-box>
  );
}

interface CustomizationForm {
  id: string | null;
  type: string;
  description: string;
  fee: string;
  required: boolean;
  inputMode: "free" | "options";
  choices: string[];
}

const EMPTY_CUSTOMIZATION: CustomizationForm = {
  id: null,
  type: "",
  description: "",
  fee: "",
  required: false,
  inputMode: "free",
  choices: [],
};

function CustomizationEditor({
  productId,
  customizations,
  currency,
}: {
  productId: string;
  customizations: CustomizationData[];
  currency: string;
}) {
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<CustomizationForm>(EMPTY_CUSTOMIZATION);
  const saving = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) {
      shopify.toast.show("Customizations saved");
      setEditing(null);
    }
  }, [fetcher.state, fetcher.data, shopify]);

  const startNew = () => {
    setForm(EMPTY_CUSTOMIZATION);
    setEditing("new");
  };

  const startEdit = (c: CustomizationData) => {
    setForm({
      id: c.id,
      type: c.type,
      description: c.description,
      fee: c.feeCents > 0 ? (c.feeCents / 100).toFixed(2) : "",
      required: c.required,
      inputMode: c.inputMode,
      choices: c.choices.length ? [...c.choices] : [],
    });
    setEditing(c.id);
  };

  const submit = () => {
    fetcher.submit(
      {
        intent: "saveCustomization",
        productId,
        customizationId: form.id ?? "",
        payload: JSON.stringify({
          type: form.type,
          description: form.description,
          required: form.required,
          feeCents: Math.round((Number(form.fee) || 0) * 100),
          inputMode: form.inputMode,
          choices: form.choices,
        }),
      },
      { method: "POST" },
    );
  };

  const editor = (
    <s-box padding="base" borderWidth="base" borderRadius="base">
      <s-stack direction="block" gap="base">
        <s-text-field
          label="Type — e.g. Color, Size, Engraving"
          value={form.type}
          maxLength={30}
          onChange={(event) => setForm((f) => ({ ...f, type: event.currentTarget.value ?? "" }))}
        />
        <s-text-field
          label="Description — what this customization is"
          value={form.description}
          maxLength={200}
          details="Shown to the shopper and sent to the AI model together with their choice."
          onChange={(event) => setForm((f) => ({ ...f, description: event.currentTarget.value ?? "" }))}
        />
        <s-select
          label="How does the shopper choose?"
          value={form.inputMode}
          onChange={(event) =>
            setForm((f) => ({
              ...f,
              inputMode: event.currentTarget.value === "options" ? "options" : "free",
            }))
          }
        >
          <s-option value="free">Free form — the shopper types the value</s-option>
          <s-option value="options">Defined options — the shopper picks one</s-option>
        </s-select>
        {form.inputMode === "options" ? (
          <s-stack direction="block" gap="base">
            <s-paragraph>Options the shopper can pick from:</s-paragraph>
            {form.choices.map((choice, i) => (
              <s-stack key={i} direction="inline" gap="base" alignItems="center">
                <s-text-field
                  label={`Option ${i + 1}`}
                  value={choice}
                  maxLength={30}
                  onChange={(event) =>
                    setForm((f) => ({
                      ...f,
                      choices: f.choices.map((c, j) => (j === i ? (event.currentTarget.value ?? "") : c)),
                    }))
                  }
                />
                <s-button
                  variant="tertiary"
                  onClick={() =>
                    setForm((f) => ({ ...f, choices: f.choices.filter((_, j) => j !== i) }))
                  }
                >
                  Remove
                </s-button>
              </s-stack>
            ))}
            <s-button
              variant="tertiary"
              onClick={() => setForm((f) => ({ ...f, choices: [...f.choices, ""] }))}
            >
              Add option
            </s-button>
          </s-stack>
        ) : null}
        <s-text-field
          label={`Fee per item (${currency})`}
          value={form.fee}
          placeholder="0.00"
          details="Leave empty or 0 for free."
          onChange={(event) => setForm((f) => ({ ...f, fee: event.currentTarget.value ?? "" }))}
        />
        <s-switch
          label="Required — the shopper must fill this in"
          checked={form.required}
          onChange={(event) => setForm((f) => ({ ...f, required: Boolean(event.currentTarget.checked) }))}
        />
        <s-stack direction="inline" gap="base">
          <s-button onClick={submit} {...(saving ? { loading: true } : {})}>
            Save customization
          </s-button>
          <s-button variant="tertiary" onClick={() => setEditing(null)}>
            Cancel
          </s-button>
        </s-stack>
      </s-stack>
    </s-box>
  );

  return (
    <s-stack direction="block" gap="base">
      <s-divider />
      <s-heading>Customizations</s-heading>
      <s-paragraph>
        What shoppers can personalize on this product — e.g. Color, Size or Engraving. Each
        customization has a description (sent to the AI model with the shopper's choice) and an
        optional fee per item.
      </s-paragraph>

      {fetcher.data && fetcher.data.ok === false && fetcher.data.error ? (
        <s-banner tone="critical" heading="Couldn't save customization">
          <s-paragraph>{fetcher.data.error}</s-paragraph>
        </s-banner>
      ) : null}

      {customizations.length === 0 && editing === null ? (
        <s-paragraph>No customizations yet for this product.</s-paragraph>
      ) : null}

      {customizations.map((c) =>
        editing === c.id ? (
          <div key={c.id}>{editor}</div>
        ) : (
          <s-stack key={c.id} direction="inline" gap="base" alignItems="center">
            <s-text type="strong">{c.type}</s-text>
            <s-text>{c.description}</s-text>
            <s-text>
              {c.inputMode === "options" ? `Options: ${c.choices.join(", ")}` : "Free form"}
              {" · "}
              {c.feeCents > 0 ? `${(c.feeCents / 100).toFixed(2)} ${currency} fee` : "Free"}
              {c.required ? " · required" : ""}
            </s-text>
            <s-button variant="tertiary" onClick={() => startEdit(c)}>
              Edit
            </s-button>
            <s-button
              variant="tertiary"
              onClick={() =>
                fetcher.submit(
                  { intent: "deleteCustomization", productId, customizationId: c.id },
                  { method: "POST" },
                )
              }
            >
              Delete
            </s-button>
          </s-stack>
        ),
      )}

      {editing === "new" ? editor : null}
      {editing === null ? <s-button onClick={startNew}>Add customization</s-button> : null}
    </s-stack>
  );
}

export default function ProductsPage() {
  const { products, presets, currency, feesActive } = useLoaderData<typeof loader>();
  const feeFetcher = useFetcher<typeof action>();

  const toggleFees = (enable: boolean) => {
    feeFetcher.submit({ intent: "toggleFees", enable: enable ? "1" : "0" }, { method: "POST" });
  };

  return (
    <s-page heading="Products">
      <s-banner
        tone={feesActive ? "success" : "info"}
        heading={
          feesActive
            ? "Customization fees are active at checkout"
            : "Customization fees are not active yet"
        }
      >
        <s-paragraph>
          Fees set on a product are added to the cart at checkout by a Cart Transform function. Turn
          this on once you have set a fee on at least one product.
        </s-paragraph>
        {feeFetcher.data && feeFetcher.data.ok === false && feeFetcher.data.error ? (
          <s-paragraph>{feeFetcher.data.error}</s-paragraph>
        ) : null}
        <s-button
          onClick={() => toggleFees(!feesActive)}
          {...(feeFetcher.state !== "idle" ? { loading: true } : {})}
        >
          {feesActive ? "Disable fees at checkout" : "Enable fees at checkout"}
        </s-button>
      </s-banner>

      <s-paragraph>
        Control what shoppers can customize on each product and charge for it if you want to.
        Products without a rule use the shop defaults from Settings.
      </s-paragraph>

      <s-stack direction="block" gap="base">
        {products.length === 0 ? (
          <s-paragraph>No products found.</s-paragraph>
        ) : (
          products.map((product) => (
            <ProductRuleCard
              key={product.id}
              product={product}
              presets={presets}
              currency={currency}
            />
          ))
        )}
      </s-stack>
    </s-page>
  );
}
