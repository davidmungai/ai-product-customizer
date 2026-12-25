# Testing the AI Product Customizer

## 0. Start the dev stack

```bash
cd ~/work/ai-product-customizer
shopify app dev          # keeps the app + theme extension + checkout extension live via a tunnel
```

Keep it running. The tunnel URL changes every run; the admin preview and the theme
dev server follow it automatically.

**Storefront password**: if the dev store has password protection on
(Online Store → Preferences → Password protection), every buyer-facing URL
(`/apps/ai-customizer/*`, the storefront widget, the intake link) redirects to
`/password`. Turn protection off to test buyer flows, or use the password.

## 1. Automated suites (no store interaction, real Segmind calls)

PII / retention / purge controls (local DB, no server needed):

```bash
npx tsx scripts/verify-pii-controls.ts     # 13 checks: crypto roundtrip, sweep, purge
```

Proxy + generation + order-intake suites (need a server on :3100):

```bash
# terminal A — test server
PORT=3100 SHOPIFY_APP_URL=http://localhost:3100 SHOPIFY_APP_HANDLE=ai-product-customizer \
  DEV_PLAN=free AI_CUSTOMIZER_DEV_INTAKE_ALL=1 npx react-router dev

# terminal B — suites (owner test shop: aic-test-store.myshopify.com)
SMOKE_BASE_URL=http://localhost:3100 node --env-file=.env scripts/smoke.mjs         # 15 checks
SMOKE_BASE_URL=http://localhost:3100 node --env-file=.env scripts/smoke-intake.mjs  # 13 checks
```

They exercise signed app-proxy requests, live AI generation, quota/rate limits,
the `orders/create` webhook (signed with the real secret), intake page, approval,
idempotency, expiry and invalid designs.

## 2. Admin app (embedded)

Admin → Apps → **AI Product Customizer**.
Expected: Home · Settings · Designs · Intakes · Billing, store = `superbthemes232`.

- Settings: change button label / presets → Save → reopen to confirm it persisted.
- Designs: appears after any generation (storefront or intake).

## 3. Storefront widget (theme app extension)

1. Online Store → Themes → the dev theme created by `shopify app dev` → **Customize**.
2. Product template → Add block → Apps → **AI Product Customizer** → Save.
3. Open that product on the storefront → click **Customize with AI**.
4. Type a prompt or pick a preset → **Preview my design** (live call, ~10–15 s).
5. Image appears → Add to cart → cart line has the design attached (hidden `_ai_gen`
   line property). Admin → Designs should show a new row, surface `product`.
6. Cart template: same Add block flow to get the cart-page Customize button
   (updates an existing line).

## 4. Checkout extension

Add the product to cart → checkout → the cart line shows the Preact
`ai-customizer-checkout` extension target
(`purchase.checkout.cart-line-item.render-after`). It uses the approved
Network access to call `/apps/ai-customizer/*`.

## 5. Order intake (post-order customization)

1. Tag the product with the intake tag (default `custom-order`) — product →
   Tags. Or change the tag in app → **Intakes**.
2. App → Intakes → check **Enable order intake**, hold fulfilment on, deadline.
3. Create a test order: admin → **Orders → Create order** (or a draft order →
   Mark as paid) containing the tagged product.
4. Expect:
   - a new row in app → **Intakes** ("Waiting for buyer") with a link
     `https://superbthemes232.myshopify.com/apps/ai-customizer/intake?token=…`
   - order tag `intake_awaiting_buyer`
   - a fulfillment hold on the order (Order → "On hold")
5. Open the link (storefront must not be password-protected) → describe a style →
   preview → **Approve**.
6. Expect after approval: intake status "Design approved"; order tags
   `design_approved`; hold released; order metafields `custom_intake.*`
   (`status`, `approved_at`, `design_url`, `prompt`, `preset`).

Email sending only happens when `RESEND_API_KEY` + `INTAKE_FROM_EMAIL` are set in
`.env`; otherwise copy the link from the Intakes table.

## 6. Inspect the personal-data controls

```bash
# email is ciphertext at rest (enc:v1:...)
sqlite3 prisma/dev.sqlite "select substr(customerEmail,1,24) from OrderIntake order by createdAt desc limit 3;"
# access log
sqlite3 prisma/dev.sqlite "select actor, action, count(*) from DataAccessLog group by 1,2;"
# encrypted backup (writes backups/db-<ts>.sqlite.enc)
BACKUP_ENCRYPTION_KEY='choose-a-passphrase' scripts/backup-encrypted.sh
```

## 7. Webhooks

- Dev preview registers `app/uninstalled`, `app/scopes_update`, `orders/create`
  and the compliance trio (`customers/data_request`, `customers/redact`,
  `shop/redact`) — all relative to the tunnel via `automatic_update_urls_on_dev`.
- Check deliveries: Dev Dashboard → your app → **Logs**.
- `orders/create` requires PCD development access, which is now granted
  (subscription accepted in dev preview).
