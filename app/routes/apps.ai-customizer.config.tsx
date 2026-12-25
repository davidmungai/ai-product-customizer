import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { getShopSettings } from "../lib/settings.server";
import { applyCors, json } from "../lib/http.server";

/**
 * App proxy: GET /apps/ai-customizer/config
 *
 * Public storefront config for the widget (labels, presets, limits). No
 * secrets, no prompts, no other shops' data.
 */
export async function loader({ request }: LoaderFunctionArgs) {
  const { session } = await authenticate.public.appProxy(request);
  if (!session?.shop) {
    const headers = new Headers();
    applyCors(headers);
    return json({ enabled: false }, { status: 401, headers });
  }

  const settings = await getShopSettings(session.shop);

  return json({
    enabled: settings.enabled,
    buttonLabel: settings.buttonLabel,
    modalTitle: settings.modalTitle,
    modalIntro: settings.modalIntro,
    maxPromptLength: settings.maxPromptLength,
    presets: settings.presets.map((preset) => ({
      id: preset.id,
      name: preset.name,
      emoji: preset.emoji,
    })),
  });
}
