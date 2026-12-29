import type { MetaFunction } from "react-router";

export const meta: MetaFunction = () => [
  { title: "Privacy policy · AI Product Customizer" },
  { name: "description", content: "How the AI Product Customizer app processes personal data." },
];

const styles = {
  main: { maxWidth: 760, margin: "0 auto", padding: "40px 20px 64px", fontFamily: "Inter, system-ui, sans-serif", lineHeight: 1.55, color: "#1f2937" },
  h1: { fontSize: 30, margin: "0 0 4px" },
  h2: { fontSize: 20, margin: "28px 0 8px" },
  table: { borderCollapse: "collapse" as const, width: "100%", margin: "12px 0" },
  cell: { border: "1px solid #d1d5db", padding: "8px 10px", verticalAlign: "top" as const, textAlign: "left" as const },
};

export default function PrivacyPolicy() {
  return (
    <main style={styles.main}>
      <h1 style={styles.h1}>Privacy policy — AI Product Customizer</h1>
      <p>
        <em>Last updated: 2026-12-29</em>
      </p>
      <p>
        AI Product Customizer ("the app", "we") is a Shopify app that lets a store's shoppers
        customise a product with AI and approve the design after ordering. This policy explains the
        personal data the app processes on behalf of the merchant (the store that installs it), why,
        and for how long.
      </p>

      <h2 style={styles.h2}>What we process</h2>
      <table style={styles.table}>
        <thead>
          <tr>
            <th style={styles.cell}>Data</th>
            <th style={styles.cell}>Source</th>
            <th style={styles.cell}>Purpose</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style={styles.cell}>Buyer email address</td>
            <td style={styles.cell}>Shopify orders/create webhook (order email / contact email)</td>
            <td style={styles.cell}>Send the buyer the link to design and approve their custom item</td>
          </tr>
          <tr>
            <td style={styles.cell}>Order name/number, line item and product/variant titles, quantity</td>
            <td style={styles.cell}>Shopify order + line item</td>
            <td style={styles.cell}>Identify which ordered item needs a custom design; hold fulfillment until it is approved</td>
          </tr>
          <tr>
            <td style={styles.cell}>Shopper design prompt and generated design image</td>
            <td style={styles.cell}>Buyer's input on the proof page</td>
            <td style={styles.cell}>Produce and show the design proof; write the approved design to the order</td>
          </tr>
          <tr>
            <td style={styles.cell}>Store settings and access tokens</td>
            <td style={styles.cell}>Shopify</td>
            <td style={styles.cell}>Operate the app for the store</td>
          </tr>
        </tbody>
      </table>
      <p>
        We do <strong>not</strong> collect customer names, phone numbers or addresses, and we do not
        use personal data for analytics, advertising or marketing. We never sell personal data. No
        automated decision-making with legal or significant effects is made.
      </p>

      <h2 style={styles.h2}>How it is used</h2>
      <ul>
        <li>to let the buyer open their proof page and submit/approve a design;</li>
        <li>to email the proof link (only if the merchant has enabled email);</li>
        <li>to place and release a fulfillment hold on the order until the design is approved, and to tag/label the order;</li>
        <li>to keep the app secure and auditable (access logs without personal data).</li>
      </ul>

      <h2 style={styles.h2}>Processors</h2>
      <ul>
        <li>
          <strong>Segmind</strong> — AI image generation: receives the product photo and the
          shopper's prompt only (no buyer email or order data).
        </li>
        <li>
          <strong>Resend</strong> — email delivery: receives the buyer email address and the proof link.
        </li>
        <li>
          <strong>Hosting/database provider</strong> — stores the app database and image files on
          encrypted storage.
        </li>
      </ul>

      <h2 style={styles.h2}>Retention</h2>
      <p>
        Personal data is deleted automatically after <strong>90 days</strong> (configurable), and
        immediately when the app is uninstalled from the store. Backups are encrypted and rotated.
      </p>

      <h2 style={styles.h2}>Security</h2>
      <p>
        Data is encrypted in transit (TLS) and personal data (buyer email) is encrypted at rest with
        AES-256-GCM. Access is limited to the app maintainer and is logged.
      </p>

      <h2 style={styles.h2}>Your rights / requests</h2>
      <p>
        Merchants and their customers can ask for access, correction or deletion of personal data.
        The app handles Shopify's mandatory <code>customers/data_request</code> and{" "}
        <code>customers/redact</code> webhooks, and deletes all store data on uninstall. For any
        request, contact <a href="mailto:mungahdaudi@gmail.com">mungahdaudi@gmail.com</a>; we respond
        within 30 days.
      </p>

      <h2 style={styles.h2}>Changes</h2>
      <p>We will post changes to this policy at this location and note the new date.</p>
    </main>
  );
}
