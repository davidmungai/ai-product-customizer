import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Outlet, useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";
import { useEffect } from "react";
import { useAppBridge } from "@shopify/app-bridge-react";

import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);

  // eslint-disable-next-line no-undef
  return { apiKey: process.env.SHOPIFY_API_KEY || "" };
};


/**
 * Fires one same-origin request per embedded page load with an App Bridge session
 * token in the Authorization header. The App Store "using session tokens for user
 * authentication" embedded-app check looks for this header on requests to the app's
 * own backend.
 */
function SessionTokenPing() {
  const shopify = useAppBridge();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = await shopify.idToken();
        if (cancelled) return;
        const res = await fetch("/app/session-check", {
          headers: { Authorization: `Bearer ${token}` },
        });
        (window as unknown as { __aicSessionPing?: string }).__aicSessionPing = String(res.status);
      } catch {
        // best-effort: never block the app on the ping
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [shopify]);

  return null;
}

export default function App() {
  const { apiKey } = useLoaderData<typeof loader>();

  return (
    <AppProvider apiKey={apiKey}>
      <SessionTokenPing />
      <s-app-nav>
        <s-link href="/app">Home</s-link>
        <s-link href="/app/products">Products</s-link>
        <s-link href="/app/settings">Settings</s-link>
        <s-link href="/app/designs">Designs</s-link>
        <s-link href="/app/intakes">Intakes</s-link>
        <s-link href="/app/billing">Billing</s-link>
      </s-app-nav>
      <Outlet />
    </AppProvider>
  );
}

// Shopify needs React Router to catch some thrown responses, so that their headers are included in the response.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
