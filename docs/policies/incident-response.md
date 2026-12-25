# Security incident response policy

Applies to the AI Product Customizer Shopify app.

## Definition

A security incident is any confirmed or suspected unauthorised access to,
disclosure of, or loss of app data or credentials, including: leaked API
secrets (`PII_ENCRYPTION_KEY`, `SHOPIFY_API_SECRET`, `SEGMIND_API_KEY`,
`RESEND_API_KEY`, `BACKUP_ENCRYPTION_KEY`), exposed database or backups, or a
compromised maintainer account.

## Contacts

- Maintainer / incident lead: David Mungai, mungahdaudi@gmail.com
- Shopify Partner support: Partner Dashboard → Support (Shopify must be
  notified of any incident affecting protected customer data as soon as
  possible and within any deadline the Protected Customer Data terms or law
  requires)
- Merchant notification is done by the incident lead (see below)

## Steps

1. **Detect & log** (same day): record what happened, when it was noticed,
   what data and how many records are affected. Do not paste personal data
   into the incident notes.
2. **Contain** (within hours): rotate the affected secret(s) — `openssl rand`
   for `PII_ENCRYPTION_KEY` (re-encrypt stored emails after rotation),
   rotate the Shopify client secret in the Dev Dashboard, revoke API keys at
   Segmind/Resend, rotate the host/DB credentials; disable compromised accounts
   (2FA reset); take the affected component offline if exploitation is ongoing.
3. **Assess**: identify affected shops, records (intakes, designs, access logs)
   and whether PII (buyer email) was exposed. Data at rest is encrypted with
   AES-256-GCM and backups with AES-256-CBC; a stolen ciphertext without the
   key is not usable, but treat it as a potential breach until proven otherwise.
4. **Notify**: inform Shopify Partner support promptly; notify affected
   merchants with what happened, what data was involved, and what they should
   do; where GDPR or other law applies, notify the competent authority within
   72 hours of becoming aware unless the risk is unlikely.
5. **Eradicate & recover**: patch the root cause, restore from the most recent
   encrypted backup if data was corrupted or deleted, verify integrity, then
   re-enable services.
6. **Post-incident review** (within 5 working days): write up root cause,
   timeline, impact, and concrete preventive actions; update this policy and
   the DLP controls in `data-protection.md` as needed.

## Preventive baseline

- Secrets only in the host's secret store / `.env` (never committed).
- 2FA and a password manager on all maintainer accounts.
- Minimal scopes; PCD access limited to Level 1 + email.
- Encryption at rest, encrypted backups, retention sweep, access logging
  (see `data-protection.md`).
- Dependency updates and `npm audit` reviewed regularly.
