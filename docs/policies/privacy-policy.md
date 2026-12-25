# Privacy policy — AI Product Customizer

_Last updated: 2026-12-25_

AI Product Customizer ("the app", "we") is a Shopify app that lets a store's
shoppers customise a product with AI and approve the design after ordering.
This policy explains the personal data the app processes on behalf of the
merchant (the store that installs it), why, and for how long.

## What we process

| Data | Source | Purpose |
| --- | --- | --- |
| Buyer email address | Shopify `orders/create` webhook (order email / contact email) | Send the buyer the link to design and approve their custom item |
| Order name/number, line item and product/variant titles, quantity | Shopify order + line item | Identify which ordered item needs a custom design; hold fulfillment until it is approved |
| Shopper design prompt and generated design image | Buyer's input on the proof page | Produce and show the design proof; write the approved design to the order |
| Store settings and access tokens | Shopify | Operate the app for the store |

We do **not** collect customer names, phone numbers or addresses, and we do
not use personal data for analytics, advertising or marketing. We never sell
personal data. No automated decision-making with legal or significant effects
is made.

## How it is used

- to let the buyer open their proof page and submit/approve a design;
- to email the proof link (only if the merchant has enabled email);
- to place and release a fulfillment hold on the order until the design is
  approved, and to tag/label the order;
- to keep the app secure and auditable (access logs without personal data).

## Processors

- **Segmind** — AI image generation: receives the product photo and the
  shopper's prompt only (no buyer email or order data).
- **Resend** — email delivery: receives the buyer email address and the proof
  link.
- **Hosting/database provider** — stores the app database and image files on
  encrypted storage.

## Retention

Personal data is deleted automatically after **90 days** (configurable), and
immediately when the app is uninstalled from the store. Backups are encrypted
and rotated.

## Security

Data is encrypted in transit (TLS) and personal data (buyer email) is encrypted
at rest with AES-256-GCM. Access is limited to the app maintainer and is logged.

## Your rights / requests

Merchants and their customers can ask for access, correction or deletion of
personal data. The app handles Shopify's mandatory `customers/data_request`
and `customers/redact` webhooks, and deletes all store data on uninstall.
For any request, contact **mungahdaudi@gmail.com**; we respond within 30 days.

## Changes

We will post changes to this policy at this location and note the new date.
