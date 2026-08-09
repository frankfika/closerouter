import assert from "node:assert/strict";
import test from "node:test";
import { OllamaAdapter, ollamaRuntimeBaseUrl } from "../../src/providers/index.js";
import type { FetchLike, ProviderAccount } from "../../src/providers/index.js";

const account: ProviderAccount = {
  id: "ollama-1",
  slug: "desk-ollama",
  name: "Desktop Ollama",
  kind: "ollama",
  baseUrl: "http://127.0.0.1:11434/v1/",
};

test("uses Ollama native tags discovery and normalizes local models", async () => {
  let requestedUrl = "";
  let authorization: string | null = "not-called";
  const fetch: FetchLike = async (input, init) => {
    requestedUrl = input.toString();
    authorization = new Headers(init?.headers).get("authorization");
    return Response.json({
      models: [
        {
          name: "qwen3:8b",
          model: "qwen3:8b",
          modified_at: "2026-08-08T12:34:56.000Z",
          size: 5_000,
          digest: "sha256:abc",
          details: { family: "qwen3", parameter_size: "8B" },
        },
      ],
    });
  };
  const adapter = new OllamaAdapter({
    fetch,
    now: () => new Date("2026-08-09T00:00:00.000Z"),
  });

  const result = await adapter.discoverModels(account);

  assert.equal(requestedUrl, "http://127.0.0.1:11434/api/tags");
  assert.equal(authorization, null);
  assert.equal(result.models[0]?.id, "desk-ollama/qwen3:8b");
  assert.equal(result.models[0]?.locality, "local");
  assert.equal(result.models[0]?.capabilities.chat, null);
  assert.equal(result.models[0]?.capabilities.streaming, null);
  assert.deepEqual(result.models[0]?.metadata, {
    size: 5_000,
    digest: "sha256:abc",
    details: { family: "qwen3", parameter_size: "8B" },
  });
});

test("maps Ollama native and OpenAI request URLs without duplicating v1", () => {
  const adapter = new OllamaAdapter();

  assert.equal(
    adapter.getOpenAIRequestUrl(account, "/chat/completions"),
    "http://127.0.0.1:11434/v1/chat/completions",
  );
  assert.equal(
    adapter.getOpenAIRequestUrl(account, "/v1/embeddings"),
    "http://127.0.0.1:11434/v1/embeddings",
  );
  assert.equal(ollamaRuntimeBaseUrl("http://ollama.lan:11434/api/"), "http://ollama.lan:11434");
});

test("passes an optional API key to a protected remote Ollama runtime", async () => {
  let authorization: string | null = null;
  const fetch: FetchLike = async (_input, init) => {
    authorization = new Headers(init?.headers).get("authorization");
    return Response.json({ models: [] });
  };
  const adapter = new OllamaAdapter({ fetch });

  const result = await adapter.testConnection({
    ...account,
    baseUrl: "https://ollama.example.test",
    apiKey: "remote-secret",
    locality: "lan",
  });

  assert.equal(result.ok, true);
  assert.equal(result.modelCount, 0);
  assert.equal(authorization, "Bearer remote-secret");
});

test("rejects malformed native discovery responses", async () => {
  const adapter = new OllamaAdapter({
    fetch: async () => Response.json({ data: [] }),
  });

  const result = await adapter.testConnection(account);

  assert.equal(result.ok, false);
  assert.equal(result.error?.code, "INVALID_PROVIDER_RESPONSE");
});
