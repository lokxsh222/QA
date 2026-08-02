import { createCipheriv, createDecipheriv, randomBytes, scrypt, timingSafeEqual } from "crypto";
import { promisify } from "util";

const scryptAsync = promisify(scrypt);

const ALGO = "aes-256-gcm";
const KEY_LEN = 32;

function getEncryptionKey(): Buffer {
  const secret = process.env.SESSION_SECRET || process.env.JIRA_CLIENT_SECRET || "dev-insecure-change-me";
  return Buffer.from(secret.padEnd(KEY_LEN, "0").slice(0, KEY_LEN));
}

/** Encrypt sensitive tokens for DB storage (OAuth access/refresh tokens). */
export async function encryptSecret(plaintext: string): Promise<string> {
  const iv = randomBytes(12);
  const key = getEncryptionKey();
  const cipher = createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

/** Decrypt tokens loaded from DB. */
export async function decryptSecret(stored: string): Promise<string | null> {
  try {
    const [ivHex, tagHex, dataHex] = stored.split(":");
    if (!ivHex || !tagHex || !dataHex) return null;
    const key = getEncryptionKey();
    const decipher = createDecipheriv(ALGO, key, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, "hex")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  } catch {
    return null;
  }
}

/** Hash password / API token with scrypt (salt:hex format). */
export async function hashWithScrypt(value: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(value, salt, 64)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

/** Verify scrypt hash. */
export async function verifyScryptHash(value: string, stored: string): Promise<boolean> {
  const [salt, key] = stored.split(":");
  if (!salt || !key) return false;
  const derived = (await scryptAsync(value, salt, 64)) as Buffer;
  const storedBuf = Buffer.from(key, "hex");
  if (derived.length !== storedBuf.length) return false;
  return timingSafeEqual(derived, storedBuf);
}
