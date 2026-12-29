import { authenticate } from "../shopify.server";

/**
 * Same-origin endpoint hit by the embedded layout on every page load with an
 * App Bridge session token in the Authorization header (see SessionTokenPing in
 * app.tsx). Proves session-token auth to the App Store embedded-app check.
 */
export const loader = async ({ request }: { request: Request }) => {
  await authenticate.admin(request);
  return Response.json({ ok: true });
};
