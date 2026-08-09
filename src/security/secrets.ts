import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const PREFIX = "crsec:v1";

function encryptionKey(masterKey: string): Buffer {
  return createHash("sha256").update("closerouter-provider-secret\0").update(masterKey).digest();
}

export function encryptSecret(plaintext: string, masterKey: string): string {
  if (!plaintext) throw new Error("Cannot encrypt an empty secret");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(masterKey), nonce);
  cipher.setAAD(Buffer.from(PREFIX));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, nonce.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(":");
}

export function decryptSecret(value: string, masterKey: string): string {
  const parts = value.split(":");
  if (parts.length !== 5 || `${parts[0]}:${parts[1]}` !== PREFIX) throw new Error("Unsupported encrypted secret format");
  const nonce = Buffer.from(parts[2]!, "base64url");
  const tag = Buffer.from(parts[3]!, "base64url");
  const ciphertext = Buffer.from(parts[4]!, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(masterKey), nonce);
  decipher.setAAD(Buffer.from(PREFIX));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}
