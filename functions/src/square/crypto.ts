/**
 * Locks platform access passes before they are stored. The key lives in Secret
 * Manager (CONNECTOR_TOKEN_KEY, 32 random bytes, base64), so a copy of the
 * database alone does not reveal any pass.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

function keyFrom(base64Key: string): Buffer {
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== 32) throw new Error("CONNECTOR_TOKEN_KEY must be 32 bytes, base64-encoded");
  return key;
}

/** AES-256-GCM. Output: "v1.<iv>.<tag>.<ciphertext>", each part base64url. */
export function seal(plain: string, base64Key: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(base64Key), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), body].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

export function open(sealed: string, base64Key: string): string {
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || body === undefined) throw new Error("not a sealed value");
  const decipher = createDecipheriv("aes-256-gcm", keyFrom(base64Key), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
}

/**
 * Square signs each webhook: base64 HMAC-SHA256 of (the URL it was sent to +
 * the raw body), keyed with the subscription's signature key.
 */
export function squareSignatureValid(signature: string | undefined, notificationUrl: string, rawBody: string, signatureKey: string): boolean {
  if (!signature || !signatureKey) return false;
  const expected = createHmac("sha256", signatureKey).update(notificationUrl + rawBody).digest();
  let given: Buffer;
  try { given = Buffer.from(signature, "base64"); } catch { return false; }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export const randomState = () => randomBytes(24).toString("base64url");
