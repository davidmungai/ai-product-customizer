/**
 * Load `.env` into process.env at server startup.
 *
 * `shopify app dev` injects SHOPIFY_API_KEY / SHOPIFY_API_SECRET / SCOPES into
 * the app process but NOT the app's own settings (PII_ENCRYPTION_KEY,
 * DATA_RETENTION_DAYS, RESEND_API_KEY, INTAKE_FROM_EMAIL, SEGMIND_API_KEY...).
 * Node's built-in parser never overrides variables that are already set, so
 * values injected by the CLI / host always win.
 */
let loaded = false;

export function loadEnvOnce(): void {
  if (loaded) return;
  loaded = true;
  try {
    // Node >= 20.12
    (process as unknown as { loadEnvFile?: (path?: string) => void }).loadEnvFile?.();
  } catch {
    // No .env file present (production, tests) — environment comes from the host.
  }
}

loadEnvOnce();
