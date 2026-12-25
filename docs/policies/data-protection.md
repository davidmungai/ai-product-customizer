# Data protection & data loss prevention policy

Applies to the **AI Product Customizer** Shopify app (client_id
`15efb740142fccc3d81f3b89568766c7`). This document is the operator's working
policy for personal data, and is the basis for the answers in Shopify's
Protected customer data (PCD) questionnaire.

## 1. Personal data processed

| Data | Where it lives | Why |
| --- | --- | --- |
| Buyer email (from `orders/create` webhook: `order.email` / `contact_email`) | `OrderIntake.customerEmail` (encrypted) | Send the proof link for a custom-order item; nothing else |
| Order name/number, line item id, product/variant title, quantity | `OrderIntake` | Match the design to the order line and hold fulfillment until approved |
| Shopper prompt, chosen preset, generated image | `Generation` and files under `AI_CUSTOMIZER_STORAGE_DIR` | Produce and show the design proof |
| Merchant shop settings, offline/online session tokens | `ShopSettings`, `Session` | Run the app for the shop |
| Access log rows (shop, actor, action, target id, time) | `DataAccessLog` (no PII) | Prove/audit access to personal data |

Nothing else is collected. No customer names, phones or addresses are
requested or stored; the PCD declaration requests Level 1 (customer data) and
Level 2 **email only**.

## 2. Minimisation & purpose limitation

- Only the fields above are read from Shopify. The webhook payload is not
  persisted as-is.
- Data is used only to deliver the custom-order intake (show the proof page,
  email the link, hold/release fulfillment, write order metafields).
- No analytics, profiling, advertising, marketing, or sale of data. No
  automated decision-making with legal effect.
- Customer consent decisions and opt-outs are respected: if a customer is
  redacted (`customers/redact`) the matching intake rows are deleted.

## 3. Encryption

- **In transit**: HTTPS/TLS everywhere (Shopify admin, app proxy, webhooks).
  No plaintext HTTP endpoints.
- **At rest (application layer)**: personal data in `OrderIntake.customerEmail`
  is encrypted with AES-256-GCM (`app/lib/crypto.server.ts`, format
  `enc:v1:<iv>.<tag>.<ciphertext>`). Key comes from `PII_ENCRYPTION_KEY`
  (32 bytes, base64 or 64 hex chars) held in the host's secret store.
  Legacy plaintext rows are read transparently and re-encrypted on next write.
- **At rest (storage layer)**: production runs on an encrypted managed database
  and encrypted block storage; the local SQLite file is developer-only.
- **Backups**: `scripts/backup-encrypted.sh` takes a consistent snapshot and
  encrypts it with AES-256-CBC (PBKDF2, 200,000 iterations, salted, openssl).
  The backup passphrase (`BACKUP_ENCRYPTION_KEY`) lives in the secret manager,
  never beside the backups. Backups are also covered by the storage-layer
  encryption above.

## 4. Data loss prevention (DLP) strategy

1. **Minimise**: collect email + the minimum order fields; nothing else.
2. **Never log PII**: emails, tokens and prompts are not written to logs;
   error logs contain ids only. Access log rows carry no PII.
3. **Encrypt personal data** at rest and in transit (section 3).
4. **Least privilege**: one maintainer account with 2FA and a password manager;
   no shared logins; production secrets only in the host's secret store.
5. **No third-party PII sharing**: the AI provider (Segmind) receives only the
   product image and the shopper's prompt, never buyer email or order data.
   Email delivery (Resend) receives the buyer address and the proof link only.
6. **Separate test and production data**: local SQLite dev database and test
   shop (`aic-test-store.myshopify.com`) are distinct from production; real
   customer data is never copied into test environments.
7. **Deletion**: retention sweep (section 5) and immediate purge on uninstall.
8. **Monitoring & response**: see `incident-response.md`.

## 5. Retention

- Default retention window: **90 days** (`DATA_RETENTION_DAYS`), applied to
  `OrderIntake`, `Generation` (and their image files) and `DataAccessLog`.
- The sweep runs opportunistically (at most once per hour per process) when the
  admin Intakes page or a buyer proof page is loaded:
  `maybeRunRetentionSweep()` in `app/lib/retention.server.ts`. It is idempotent.
- On `app/uninstalled` the `purgeShopData(shop)` routine deletes every row and
  stored image for the shop immediately (`app/routes/webhooks.app.uninstalled.tsx`).
- A design approved on an order is also written to an order metafield by the
  merchant's Shopify store; that copy is owned by the merchant's store, not by
  this app.

## 6. Access control and access logging

- Access to the app database/files requires the maintainer's credentials
  (2FA, strong unique password, password manager).
- Every read of personal data through the app is recorded in `DataAccessLog`:
  - `intake.list` — merchant opens the Intakes admin page (sees buyer email)
  - `intake.view` — buyer opens their proof page
  - `intake.approve` — buyer approves a design
  Rows store shop, actor type, action, target id and timestamp only.

## 7. Merchant disclosure

`privacy-policy.md` tells merchants what is processed, why, for how long, who
processes it, and how data requests are handled. It is linked from the app's
App Store listing.

## 8. Review

This policy is reviewed whenever the data model, providers or hosting change.
