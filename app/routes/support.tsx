import type { MetaFunction } from "react-router";

export const meta: MetaFunction = () => [
  { title: "Support · AI Product Customizer" },
  { name: "description", content: "Support and contact for the AI Product Customizer Shopify app." },
];

const styles = {
  main: { maxWidth: 760, margin: "0 auto", padding: "40px 20px 64px", fontFamily: "Inter, system-ui, sans-serif", lineHeight: 1.55, color: "#1f2937" },
  h1: { fontSize: 30, margin: "0 0 12px" },
  h2: { fontSize: 20, margin: "28px 0 8px" },
};

export default function Support() {
  return (
    <main style={styles.main}>
      <h1 style={styles.h1}>AI Product Customizer — support</h1>
      <p>
        Need help with the app, found a bug, or want a feature? Email{" "}
        <a href="mailto:mungahdaudi@gmail.com">mungahdaudi@gmail.com</a> and we will reply within one
        business day. Please include your store domain and a short description of what happened.
      </p>

      <h2 style={styles.h2}>How the app works</h2>
      <ul>
        <li>
          <strong>Product page</strong> — shoppers open the customizer, pick the customizations you
          defined (for example colour, size or engraving) or describe their own design, preview the
          AI design on the product photo and add it to their cart.
        </li>
        <li>
          <strong>Cart and checkout</strong> — the design image and chosen customizations stay on the
          cart line; optional per-customization fees are added to the item price.
        </li>
        <li>
          <strong>Per-product controls</strong> — in the app's Products page you choose which
          products can be customized, what customizations each product allows and what each costs.
        </li>
        <li>
          <strong>Order intake &amp; proof approval</strong> — orders for custom products can hold
          fulfillment until the buyer approves their design proof.
        </li>
      </ul>

      <h2 style={styles.h2}>Set-up checklist</h2>
      <ol>
        <li>Add the “AI Customizer” app block to your product template (Theme editor → Apps).</li>
        <li>In the app's Settings, click “Turn on cart previews” to enable the cart design image.</li>
        <li>In the app's Products page, enable customization for the products you want and define their customizations and fees.</li>
      </ol>

      <p>
        Legal information: <a href="/privacy">Privacy policy</a>.
      </p>
    </main>
  );
}
