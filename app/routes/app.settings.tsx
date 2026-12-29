import { useEffect, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import { getShopSettings, saveShopSettings, validateSettingsPayload } from "../lib/settings.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const settings = await getShopSettings(session.shop);
  const apiKey = process.env.SHOPIFY_API_KEY ?? "";
  const activate = encodeURIComponent(`${apiKey}/ai-customizer-embed`);
  const cartPreviewLink = `https://${session.shop}/admin/themes/current/editor?context=apps&activateAppId=${activate}`;
  return {
    cartPreviewLink,
    settings: {
      enabled: settings.enabled,
      buttonLabel: settings.buttonLabel,
      modalTitle: settings.modalTitle,
      modalIntro: settings.modalIntro,
      promptTemplate: settings.promptTemplate,
      systemPrompt: settings.systemPrompt,
      maxPromptLength: settings.maxPromptLength,
      hourlyLimit: settings.hourlyLimit,
      monthlyQuota: settings.monthlyQuota,
    },
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(String(formData.get("payload") ?? ""));
  } catch {
    return { ok: false, errors: ["Invalid settings payload."] };
  }
  const result = validateSettingsPayload(parsed);
  if (!result.ok) {
    return { ok: false, errors: result.errors };
  }
  await saveShopSettings(session.shop, result.data);
  return { ok: true, errors: [] as string[] };
};

interface FormState {
  enabled: boolean;
  buttonLabel: string;
  modalTitle: string;
  modalIntro: string;
  promptTemplate: string;
  systemPrompt: string;
  maxPromptLength: string;
  hourlyLimit: string;
  monthlyQuota: string;
}

export default function SettingsPage() {
  const { settings, cartPreviewLink } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const [form, setForm] = useState<FormState>({
    enabled: settings.enabled,
    buttonLabel: settings.buttonLabel,
    modalTitle: settings.modalTitle,
    modalIntro: settings.modalIntro,
    promptTemplate: settings.promptTemplate,
    systemPrompt: settings.systemPrompt,
    maxPromptLength: String(settings.maxPromptLength),
    hourlyLimit: String(settings.hourlyLimit),
    monthlyQuota: String(settings.monthlyQuota),
  });

  const saving = fetcher.state !== "idle";
  const errors = fetcher.data && fetcher.data.ok === false ? fetcher.data.errors : [];

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) {
      shopify.toast.show("Settings saved");
    }
  }, [fetcher.state, fetcher.data, shopify]);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const submitForm = (next: FormState) => {
    fetcher.submit(
      {
        payload: JSON.stringify({
          ...next,
          maxPromptLength: Number(next.maxPromptLength),
          hourlyLimit: Number(next.hourlyLimit),
          monthlyQuota: Number(next.monthlyQuota),
        }),
      },
      { method: "POST" },
    );
  };

  const save = () => submitForm(form);

  // Toggling the master switch applies immediately (no separate Save click).
  const setEnabled = (next: boolean) => {
    update("enabled", next);
    submitForm({ ...form, enabled: next });
  };

  return (
    <s-page heading="Settings">
      <s-button slot="primary-action" onClick={save} {...(saving ? { loading: true } : {})}>
        Save
      </s-button>

      {errors.length > 0 && (
        <s-banner tone="critical" heading="Couldn't save settings">
          <s-unordered-list>
            {errors.map((error) => (
              <s-list-item key={error}>{error}</s-list-item>
            ))}
          </s-unordered-list>
        </s-banner>
      )}

      <s-section heading="Storefront widget">
        <s-stack direction="block" gap="base">
          <s-switch
            label="Show AI customization on your storefront"
            checked={form.enabled}
            onChange={(event) => setEnabled(Boolean(event.currentTarget.checked))}
          />
          <s-paragraph>
            Turn this off to hide the customizer everywhere without removing the app blocks from your
            theme or the checkout extension.
          </s-paragraph>
        </s-stack>
      </s-section>

      <s-section heading="Cart design previews">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            Cart previews show the shopper their AI design image on the cart page and in the cart
            drawer. They load from an app embed in your theme, which stays off until you turn it on.
          </s-paragraph>
          <s-link href={cartPreviewLink} target="_blank">
            Turn on cart previews
          </s-link>
        </s-stack>
      </s-section>

      <s-section heading="Per-product customization">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            The settings on this page apply to every product. To override them for a single product,
            open its own customization settings: turn customization on or off, limit which styles the
            shopper can pick, turn off free-text prompts, or add a customization fee per item.
          </s-paragraph>
          <s-link href="/app/products">Set customization per product</s-link>
        </s-stack>
      </s-section>

      <s-section heading="Labels">
        <s-stack direction="block" gap="base">
          <s-text-field
            label="Button label"
            value={form.buttonLabel}
            maxLength={40}
            onChange={(event) => update("buttonLabel", (event.currentTarget.value ?? ""))}
          />
          <s-text-field
            label="Modal title"
            value={form.modalTitle}
            maxLength={60}
            onChange={(event) => update("modalTitle", (event.currentTarget.value ?? ""))}
          />
          <s-text-area
            label="Modal intro"
            value={form.modalIntro}
            rows={2}
            maxLength={280}
            onChange={(event) => update("modalIntro", (event.currentTarget.value ?? ""))}
          />
        </s-stack>
      </s-section>

      <s-section heading="AI prompt">
        <s-stack direction="block" gap="base">
          <s-text-area
            label="Prompt template"
            value={form.promptTemplate}
            rows={4}
            maxLength={600}
            details="Use {{prompt}} for the shopper's request and {{product_title}} for the product name. The template must include {{prompt}}."
            onChange={(event) => update("promptTemplate", (event.currentTarget.value ?? ""))}
          />
          <s-text-area
            label="System prompt"
            value={form.systemPrompt}
            rows={3}
            maxLength={600}
            details="Sets the model's overall role and style for every design."
            onChange={(event) => update("systemPrompt", (event.currentTarget.value ?? ""))}
          />
          <s-number-field
            label="Max prompt length"
            value={form.maxPromptLength}
            min={40}
            max={500}
            onChange={(event) => update("maxPromptLength", (event.currentTarget.value ?? ""))}
          />
        </s-stack>
      </s-section>

      <s-section heading="Limits">
        <s-stack direction="block" gap="base">
          <s-number-field
            label="Generations per visitor per hour"
            value={form.hourlyLimit}
            min={1}
            max={50}
            onChange={(event) => update("hourlyLimit", (event.currentTarget.value ?? ""))}
          />
          <s-number-field
            label="Monthly quota for this store"
            value={form.monthlyQuota}
            min={5}
            max={5000}
            details="Your plan also sets a monthly maximum. The lower of the two applies."
            onChange={(event) => update("monthlyQuota", (event.currentTarget.value ?? ""))}
          />
        </s-stack>
      </s-section>
    </s-page>
  );
}
