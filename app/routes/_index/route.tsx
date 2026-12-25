import type { LoaderFunctionArgs } from "react-router";
import { redirect, Form, useLoaderData } from "react-router";

import { login } from "../../shopify.server";

import styles from "./styles.module.css";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { showForm: Boolean(login) };
};

export default function App() {
  const { showForm } = useLoaderData<typeof loader>();

  return (
    <div className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>AI Product Customizer</h1>
        <p className={styles.text}>
          Let shoppers design their own version of any product with AI, on the product page, in the
          cart, or at checkout, then buy exactly what they designed.
        </p>
        {showForm && (
          <Form className={styles.form} method="post" action="/auth/login">
            <label className={styles.label}>
              <span>Shop domain</span>
              <input className={styles.input} type="text" name="shop" />
              <span>e.g: my-shop-domain.myshopify.com</span>
            </label>
            <button className={styles.button} type="submit">
              Log in
            </button>
          </Form>
        )}
        <ul className={styles.list}>
          <li>
            <strong>Product page</strong>. Shoppers describe their idea or tap a style preset and
            preview the design on the exact product before adding it to their cart.
          </li>
          <li>
            <strong>Cart and checkout</strong>. Customize an item that is already in the cart, or
            right at checkout, and see the design carried on the order line.
          </li>
          <li>
            <strong>Your brand rules</strong>. Control prompt templates, style presets, per-visitor
            limits and monthly quotas from the embedded admin.
          </li>
        </ul>
      </div>
    </div>
  );
}
