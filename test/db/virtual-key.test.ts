import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  VirtualKeyRepository,
  hashVirtualKey,
  openDatabase,
  verifyVirtualKey,
  virtualKeyPrefix,
} from "../../src/db/index.js";

describe("virtual key persistence", () => {
  it("stores only a hash and authenticates in constant-time-compatible form", () => {
    const db = openDatabase(":memory:");
    try {
      const repository = new VirtualKeyRepository(db);
      const rawKey = "cr_live_0123456789abcdefghijklmnopqrstuvwxyz";
      const pepper = "test-only-pepper";
      const hash = hashVirtualKey(rawKey, pepper);
      const stored = repository.create({
        prefix: virtualKeyPrefix(rawKey),
        secretHash: hash,
        label: "Codex",
        allowedModels: ["ollama-home/qwen3:8b"],
      });

      assert.notEqual(stored.secretHash, rawKey);
      assert.equal(verifyVirtualKey(rawKey, hash, pepper), true);
      assert.equal(repository.authenticate(rawKey, pepper)?.id, stored.id);
      assert.equal(repository.authenticate(`${rawKey}x`, pepper), null);

      const serializedRow = JSON.stringify(
        db.prepare("SELECT * FROM virtual_keys WHERE id = ?").get(stored.id),
      );
      assert.equal(serializedRow.includes(rawKey), false);
    } finally {
      db.close();
    }
  });
});
