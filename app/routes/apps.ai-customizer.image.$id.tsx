import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { readImage } from "../lib/storage.server";
import { applyCors } from "../lib/http.server";

/**
 * App proxy: GET /apps/ai-customizer/image/:id
 *
 * Serves a generated design image by generation id. Ids are unguessable
 * cuids; images are only reachable for stores whose proxy signed the request.
 */
export async function loader({ request, params }: LoaderFunctionArgs) {
  await authenticate.public.appProxy(request);

  const id = params.id ?? "";
  if (!/^[a-z0-9]{8,40}$/i.test(id)) {
    return new Response("Not found", { status: 404 });
  }

  const generation = await prisma.generation.findUnique({
    where: { id },
    select: { imageFile: true, contentType: true, status: true },
  });
  if (!generation?.imageFile || generation.status !== "done") {
    return new Response("Not found", { status: 404 });
  }

  const bytes = await readImage(generation.imageFile);
  if (!bytes) {
    return new Response("Not found", { status: 404 });
  }

  const headers = new Headers({
    "Content-Type": generation.contentType || "image/jpeg",
    "Content-Length": String(bytes.byteLength),
    "Cache-Control": "public, max-age=31536000, immutable",
  });
  applyCors(headers);
  // Copy to a standalone ArrayBuffer so the body is a valid BodyInit.
  const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Response(body, { status: 200, headers });
}
