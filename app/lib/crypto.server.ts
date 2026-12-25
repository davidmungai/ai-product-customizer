import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import "./env.server";

/**
 * Application-level encryption for personal data at rest (AES-256-GCM).
 *
 * Stored format: `enc:v1:<iv b64>.<auth tag b64>.<ciphertext b64>`
 * Values without the `enc:v1:` prefix are treated as legacy plaintext, so the
 * app keeps working for rows written before a key was configured.
 *
 * Key: PII_ENCRYPTION_KEY (32 bytes, base64) or 64 hex chars.
 * Generate with:  openssl rand -base64 32
 */

const PREFIX = "enc:v1:";

function encryptionKey(): Buffer | null {
  const raw = (process.env.PII_ENCRYPTION_KEY ?? "").trim();
  if (!raw) return null;
  if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, "hex");
  const buf = Buffer.from(raw, "base64");
  if (buf.length === 32) return buf;
  console.warn("[pii] PII_ENCRYPTION_KEY must be 32 bytes (base64) or 64 hex chars; PII is stored unencrypted");
  return null;
}

export function isPiiEncryptionConfigured(): boolean {
  return encryptionKey() !== null;
}

export function encryptPii(plain: string | null | undefined): string | null {
  if (plain === null || plain === undefined) return null;
  if (plain.startsWith(PREFIX)) return plain; // already encrypted
  const key = encryptionKey();
  if (!key) return plain;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64")}.${tag.toString("base64")}.${ciphertext.toString("base64")}`;
}

export function decryptPii(stored: string | null | undefined): string | null {
  if (stored === null || stored === undefined) return null;
  if (!stored.startsWith(PREFIX)) return stored; // legacy plaintext
  const key = encryptionKey();
  if (!key) {
    console.warn("[pii] PII_ENCRYPTION_KEY missing: cannot decrypt stored personal data");
    return null;
  }
  try {
    const [ivB64, tagB64, dataB64] = stored.slice(PREFIX.length).split(".");
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
  } catch {
    console.warn("[pii] decrypt failed (wrong key or corrupted value)");
    return null;
  }
}
