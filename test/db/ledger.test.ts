import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LedgerRepository, openDatabase } from "../../src/db/index.js";

describe("append-oriented ledger", () => {
  it("preserves attempts, usage corrections, costs, and routing history", () => {
    const db = openDatabase(":memory:");
    try {
      const ledger = new LedgerRepository(db);
      const request = ledger.createRequest({
        id: "request-1",
        endpoint: "/v1/chat/completions",
        stream: true,
        requestedModel: "local-fast",
        clientId: "codex",
        projectId: "closerouter",
        tags: { task: "coding" },
      });
      const attempt = ledger.createAttempt({
        id: "attempt-1",
        requestId: request.id,
        ordinal: 0,
        upstreamModel: "qwen3:8b",
        locality: "local",
        startReason: "primary",
      });
      const estimated = ledger.appendUsageFact({
        id: "usage-estimated",
        attemptId: attempt.id,
        kind: "token",
        dimension: "output_tokens",
        valueDecimal: 100,
        unit: "token",
        source: "locally_estimated",
        estimatorId: "qwen-tokenizer-v1",
      });
      ledger.appendUsageFact({
        attemptId: attempt.id,
        kind: "token",
        dimension: "output_tokens",
        valueDecimal: 98,
        unit: "token",
        source: "runtime_reported",
        replacesFactId: estimated.id,
      });
      ledger.appendUsageFact({
        attemptId: attempt.id,
        kind: "performance",
        dimension: "generation_tokens_per_second",
        valueDecimal: "31.25",
        unit: "token/s",
        source: "runtime_reported",
      });
      ledger.appendCostEntry({
        attemptId: attempt.id,
        category: "local_electricity_estimate",
        amountDecimal: "0.000021",
        currency: "CNY",
        source: "locally_estimated",
        confidence: "low",
      });
      const selected = ledger.appendRoutingEvent({
        requestId: request.id,
        attemptId: attempt.id,
        eventType: "target_selected",
        reasonCode: "prefer_local",
        metadata: { locality: "local" },
      });
      const completed = ledger.appendRoutingEvent({
        requestId: request.id,
        attemptId: attempt.id,
        eventType: "request_completed",
      });

      ledger.completeAttempt(attempt.id, { outcome: "success", upstreamStatus: 200 });
      ledger.completeRequest(request.id, {
        status: "success",
        responseStatus: 200,
        resolvedModel: "ollama-home/qwen3:8b",
      });

      assert.equal(ledger.listUsageFacts(attempt.id).length, 3);
      const current = ledger.listUsageFacts(attempt.id, true);
      assert.equal(current.length, 2);
      assert.equal(current.find((fact) => fact.dimension === "output_tokens")?.valueDecimal, "98");
      assert.equal(ledger.listCostEntries(attempt.id)[0]?.amountDecimal, "0.000021");
      assert.equal(selected.sequence, 0);
      assert.equal(completed.sequence, 1);
      assert.deepEqual(ledger.getRequest(request.id)?.tags, { task: "coding" });
      assert.throws(
        () => ledger.completeRequest(request.id, { status: "success" }),
        /already completed/,
      );
    } finally {
      db.close();
    }
  });

  it("rejects unavailable facts with values and cross-request routing links", () => {
    const db = openDatabase(":memory:");
    try {
      const ledger = new LedgerRepository(db);
      const first = ledger.createRequest({ id: "r1", endpoint: "/v1/responses", requestedModel: "a" });
      const second = ledger.createRequest({ id: "r2", endpoint: "/v1/responses", requestedModel: "b" });
      const attempt = ledger.createAttempt({
        requestId: first.id, ordinal: 0, upstreamModel: "a", locality: "cloud", startReason: "primary",
      });
      assert.throws(() => ledger.appendUsageFact({
        attemptId: attempt.id,
        kind: "token",
        dimension: "input_tokens",
        valueDecimal: 1,
        unit: "token",
        source: "unavailable",
      }));
      assert.throws(() => ledger.appendRoutingEvent({
        requestId: second.id,
        attemptId: attempt.id,
        eventType: "attempt_started",
      }), /must belong/);
    } finally {
      db.close();
    }
  });
});
