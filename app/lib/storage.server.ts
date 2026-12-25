import fs from "node:fs/promises";
import path from "node:path";

/**
 * Local-disk image storage for generated designs.
 *
 * Files live under AI_CUSTOMIZER_STORAGE_DIR (default: ./data/generations) and
 * are served back through the app proxy at /apps/ai-customizer/image/:id.
 * On ephemeral hosts, point this at a persistent volume (or swap this module
 * for S3/Supabase Storage — the interface is just save/read).
 */

const EXTENSION_BY_CONTENT_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

const CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

const SAFE_FILENAME = /^[a-zA-Z0-9_-]+\.[a-z0-9]+$/;

export function storageDir(): string {
  return process.env.AI_CUSTOMIZER_STORAGE_DIR
    ? path.resolve(process.env.AI_CUSTOMIZER_STORAGE_DIR)
    : path.join(process.cwd(), "data", "generations");
}

export function extensionForContentType(contentType: string | null | undefined): string {
  const normalized = (contentType || "").split(";")[0].trim().toLowerCase();
  return EXTENSION_BY_CONTENT_TYPE[normalized] || "jpg";
}

export function contentTypeForFilename(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() || "";
  return CONTENT_TYPE_BY_EXTENSION[ext] || "application/octet-stream";
}

/** Persist image bytes for a generation id. Returns the stored filename. */
export async function saveImage(
  id: string,
  buffer: Buffer,
  contentType: string,
): Promise<string> {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safeId) throw new Error("Invalid generation id for storage");
  const filename = `${safeId}.${extensionForContentType(contentType)}`;
  const dir = storageDir();
  await fs.mkdir(dir, { recursive: true });
  const target = path.join(dir, filename);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, buffer);
  await fs.rename(tmp, target);
  return filename;
}

/** Read a stored image. Returns null when missing or the name is unsafe. */
export async function readImage(filename: string): Promise<Buffer | null> {
  if (!SAFE_FILENAME.test(filename)) return null;
  try {
    return await fs.readFile(path.join(storageDir(), filename));
  } catch {
    return null;
  }
}

/** Delete a stored image (retention sweep / uninstall purge). */
export async function deleteImage(filename: string): Promise<boolean> {
  if (!SAFE_FILENAME.test(filename)) return false;
  try {
    await fs.unlink(path.join(storageDir(), filename));
    return true;
  } catch {
    return false;
  }
}
