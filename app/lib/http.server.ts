/**
 * Shared helpers for the public app-proxy endpoints consumed by the
 * storefront widget (theme app extension) and the checkout UI extension.
 *
 * App proxies are public endpoints: every handler must treat the request body
 * as untrusted input and must never expose other shops' data.
 */

export const PROXY_PREFIX = "/apps/ai-customizer";

/**
 * Checkout UI extensions run in a Web Worker on an origin that can change, so
 * Shopify requires `Access-Control-Allow-Origin: *` on extension-facing
 * endpoints. These endpoints only serve public, shop-scoped data and are
 * protected by the app-proxy signature (plus per-shop rate limits).
 */
export function applyCors(headers: Headers): void {
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type");
  headers.set("Access-Control-Max-Age", "86400");
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  applyCors(headers);
  return new Response(JSON.stringify(data), { ...init, headers });
}

export function jsonError(
  status: number,
  code: string,
  message: string,
): Response {
  return json({ error: { code, message } }, { status });
}

export function preflight(): Response {
  const headers = new Headers();
  applyCors(headers);
  return new Response(null, { status: 204, headers });
}

/** Storefront-relative URL of a generated design image (goes through the app proxy). */
export function imageUrlFor(generationId: string): string {
  return `${PROXY_PREFIX}/image/${generationId}`;
}

/** Safe JSON body parsing for text/plain or application/json bodies. */
export async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const text = await request.text();
    if (!text || text.length > 20_000) return null;
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
