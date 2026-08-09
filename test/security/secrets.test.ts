import assert from "node:assert/strict";
import test from "node:test";
import { decryptSecret, encryptSecret } from "../../src/security/secrets.js";

test("provider secrets round-trip without embedding plaintext", () => {
  const plaintext = "sk-provider-super-secret";
  const masterKey = "test-master-key-with-at-least-thirty-two-characters";
  const encrypted = encryptSecret(plaintext, masterKey);
  assert.match(encrypted, /^crsec:v1:/);
  assert(!encrypted.includes(plaintext));
  assert.equal(decryptSecret(encrypted, masterKey), plaintext);
});

test("provider secret authentication rejects tampering and the wrong key", () => {
  const encrypted = encryptSecret("secret", "first-master-key-with-at-least-thirty-two-chars");
  assert.throws(() => decryptSecret(encrypted, "wrong-master-key-with-at-least-thirty-two-chars"));
  const parts = encrypted.split(":");
  parts[4] = `${parts[4]!.slice(0, -1)}${parts[4]!.endsWith("A") ? "B" : "A"}`;
  assert.throws(() => decryptSecret(parts.join(":"), "first-master-key-with-at-least-thirty-two-chars"));
});
