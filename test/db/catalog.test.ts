import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DeploymentRepository,
  ProviderRepository,
  openDatabase,
  runMigrations,
} from "../../src/db/index.js";

describe("catalog persistence", () => {
  it("runs migrations idempotently", () => {
    const db = openDatabase(":memory:");
    try {
      runMigrations(db);
      runMigrations(db);
      const rows = db.prepare("SELECT version FROM schema_migrations").all();
      assert.deepEqual(rows.map((row) => row.version), [1]);
    } finally {
      db.close();
    }
  });

  it("stores providers and applies successful discovery snapshots atomically", () => {
    const db = openDatabase(":memory:");
    try {
      const providers = new ProviderRepository(db);
      const deployments = new DeploymentRepository(db);
      const provider = providers.create({
        slug: "ollama-home",
        adapterType: "ollama",
        baseUrl: "http://127.0.0.1:11434/v1",
        locality: "local",
      });

      const first = deployments.applyDiscoverySnapshot(provider.id, [
        { upstreamModelId: "qwen3:8b", capabilities: { streaming: true } },
        { upstreamModelId: "gemma3:4b" },
      ], { observedAt: "2026-01-01T00:00:00.000Z" });
      assert.equal(first.length, 2);
      assert.equal(first[0]?.publicModelId, "ollama-home/gemma3:4b");
      assert.equal(deployments.listAvailable().length, 2);

      const second = deployments.applyDiscoverySnapshot(provider.id, [
        { upstreamModelId: "qwen3:8b", capabilities: { streaming: true, tools: true } },
      ], { observedAt: "2026-01-02T00:00:00.000Z" });
      assert.equal(second.find((model) => model.upstreamModelId === "gemma3:4b")?.availability, "unavailable");
      assert.deepEqual(
        second.find((model) => model.upstreamModelId === "qwen3:8b")?.capabilities,
        { streaming: true, tools: true },
      );
      assert.equal(deployments.listAvailable().length, 1);

      assert.throws(() => deployments.applyDiscoverySnapshot(provider.id, [
        { upstreamModelId: "new-a", publicModelId: "collision" },
        { upstreamModelId: "new-b", publicModelId: "collision" },
      ]));
      assert.equal(deployments.listAvailable()[0]?.upstreamModelId, "qwen3:8b");
    } finally {
      db.close();
    }
  });
});
