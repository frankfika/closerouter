import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { after, before, test } from "node:test";
import type { AppConfig } from "../../src/config.js";
import { openDatabase } from "../../src/db/index.js";
import { createGatewayServer } from "../../src/gateway/server.js";
import { SqliteRuntime } from "../../src/runtime/sqlite-runtime.js";

const adminToken = "admin-token-for-integration-tests";
const virtualKey = "cr_live_integration-test-key";
const upstreamKey = "upstream-secret-must-not-leak";
let upstream: Server;
let gateway: Server;
let upstreamBase: string;
let gatewayBase: string;
let database: ReturnType<typeof openDatabase>;

async function listen(server: Server): Promise<string> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  return `http://127.0.0.1:${address.port}`;
}

before(async () => {
  upstream = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/v1/models") {
      assert.equal(req.headers.authorization, `Bearer ${upstreamKey}`);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ data: [{ id: "test-model", owned_by: "fixture", created: 1_700_000_000 }] }));
      return;
    }
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      assert.equal(req.headers.authorization, `Bearer ${upstreamKey}`);
      const chunks: Buffer[] = [];
      req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
        assert.equal(body.model, "test-model");
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({
          id: "chatcmpl_fixture",
          object: "chat.completion",
          model: "test-model",
          choices: [{ index: 0, message: { role: "assistant", content: "working" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 },
        }));
      });
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  upstreamBase = await listen(upstream);

  const config: AppConfig = {
    host: "127.0.0.1",
    port: 0,
    databasePath: ":memory:",
    adminToken,
    masterKey: "integration-master-key-at-least-32-characters",
    keyPepper: "integration-key-pepper-at-least-32-characters",
    bootstrapKey: virtualKey,
    contentLogging: false,
    requestBodyLimitBytes: 1024 * 1024,
    upstreamTimeoutMs: 5_000,
  };
  database = openDatabase(":memory:");
  gateway = createGatewayServer(config, new SqliteRuntime(database, config));
  gatewayBase = await listen(gateway);
});

after(async () => {
  gateway.close();
  upstream.close();
  await Promise.all([once(gateway, "close"), once(upstream, "close")]);
  database.close();
});

test("connects a BYOK provider, discovers models, proxies a call, and records the ledger", async () => {
  const created = await fetch(`${gatewayBase}/admin/v1/providers`, {
    method: "POST",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
    body: JSON.stringify({
      slug: "fixture-cloud",
      adapterType: "openai-compatible",
      baseUrl: `${upstreamBase}/v1`,
      apiKey: upstreamKey,
      locality: "cloud",
    }),
  });
  assert.equal(created.status, 201);
  const createdBody = await created.json() as { data: { id: string; hasApiKey: boolean } };
  assert.equal(createdBody.data.hasApiKey, true);
  assert(!JSON.stringify(createdBody).includes(upstreamKey));

  const refreshed = await fetch(`${gatewayBase}/admin/v1/providers/${createdBody.data.id}/refresh-models`, {
    method: "POST",
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(refreshed.status, 200);
  assert.equal(((await refreshed.json()) as { data: { modelCount: number } }).data.modelCount, 1);

  const catalog = await fetch(`${gatewayBase}/v1/models`, {
    headers: { authorization: `Bearer ${virtualKey}` },
  });
  assert.equal(catalog.status, 200);
  const catalogBody = await catalog.json() as { data: Array<{ id: string }> };
  assert.deepEqual(catalogBody.data.map((model) => model.id), ["fixture-cloud/test-model"]);

  const completion = await fetch(`${gatewayBase}/v1/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${virtualKey}`,
      "content-type": "application/json",
      "x-closerouter-client": "integration-test",
      "x-closerouter-project": "closerouter",
    },
    body: JSON.stringify({
      model: "fixture-cloud/test-model",
      messages: [{ role: "user", content: "ping" }],
    }),
  });
  assert.equal(completion.status, 200);
  assert.equal(completion.headers.get("x-closerouter-resolved-model"), "fixture-cloud/test-model");
  assert.equal(((await completion.json()) as { choices: Array<{ message: { content: string } }> }).choices[0]?.message.content, "working");

  const summary = await fetch(`${gatewayBase}/admin/v1/usage/summary`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  const summaryBody = await summary.json() as { data: Record<string, number> };
  assert.equal(summaryBody.data.requests, 1);
  assert.equal(summaryBody.data.successfulRequests, 1);
  assert.equal(summaryBody.data.inputTokens, 7);
  assert.equal(summaryBody.data.outputTokens, 3);
  assert.equal(summaryBody.data.cloudRequests, 1);

  const monthly = await fetch(`${gatewayBase}/admin/v1/usage/monthly`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(monthly.status, 200);
  const monthlyBody = await monthly.json() as {
    data: {
      totals: { inputTokens: number; outputTokens: number; totalTokens: number };
      byProvider: Array<{ name: string; totalTokens: number }>;
      byVirtualKey: Array<{ name: string; totalTokens: number }>;
      byModel: Array<{ name: string; totalTokens: number }>;
    };
  };
  assert.equal(monthlyBody.data.totals.inputTokens, 7);
  assert.equal(monthlyBody.data.totals.outputTokens, 3);
  assert.equal(monthlyBody.data.totals.totalTokens, 10);
  assert.deepEqual(monthlyBody.data.byProvider.map((row) => [row.name, row.totalTokens]), [["fixture-cloud", 10]]);
  assert.deepEqual(monthlyBody.data.byVirtualKey.map((row) => [row.name, row.totalTokens]), [["bootstrap", 10]]);
  assert.deepEqual(monthlyBody.data.byModel.map((row) => [row.name, row.totalTokens]), [["fixture-cloud/test-model", 10]]);

  const secretRow = database.prepare("SELECT encrypted_secret FROM provider_accounts").get() as { encrypted_secret: string };
  const keyRow = database.prepare("SELECT secret_hash FROM virtual_keys").get() as { secret_hash: string };
  assert(!secretRow.encrypted_secret.includes(upstreamKey));
  assert(!keyRow.secret_hash.includes(virtualKey));
});

test("rejects invalid virtual and administrator keys", async () => {
  assert.equal((await fetch(`${gatewayBase}/v1/models`, { headers: { authorization: "Bearer invalid" } })).status, 401);
  assert.equal((await fetch(`${gatewayBase}/admin/v1/providers`, { headers: { authorization: "Bearer invalid" } })).status, 401);
  assert.equal((await fetch(`${gatewayBase}/admin/v1/usage/monthly?month=2026-13`, { headers: { authorization: `Bearer ${adminToken}` } })).status, 400);
});
