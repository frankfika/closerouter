import assert from "node:assert/strict";
import test from "node:test";
import {
  OpenAICompatibleAdapter,
  createPublicModelId,
  normalizeBaseUrl,
} from "../../src/providers/index.js";
import type { FetchLike, ProviderAccount } from "../../src/providers/index.js";

const account: ProviderAccount = {
  id: "provider-1",
  slug: "OpenAI Main",
  name: "OpenAI main account",
  kind: "openai-compatible",
  baseUrl: "https://models.example.test/v1/",
  apiKey: "secret-key",
  locality: "cloud",
};

test("discovers and normalizes OpenAI-compatible models", async () => {
  let requestedUrl = "";
  let requestedAuthorization: string | null = null;
  const fetch: FetchLike = async (input, init) => {
    requestedUrl = input.toString();
    requestedAuthorization = new Headers(init?.headers).get("authorization");
    return Response.json({
      object: "list",
      data: [
        {
          id: "org/model-a",
          object: "model",
          created: 1_700_000_000,
          owned_by: "example",
          context_length: 32_768,
        },
      ],
    });
  };

  const adapter = new OpenAICompatibleAdapter({
    fetch,
    now: () => new Date("2026-08-09T00:00:00.000Z"),
  });
  const result = await adapter.discoverModels(account);

  assert.equal(requestedUrl, "https://models.example.test/v1/models");
  assert.equal(requestedAuthorization, "Bearer secret-key");
  assert.equal(result.fetchedAt, "2026-08-09T00:00:00.000Z");
  assert.deepEqual(result.models[0], {
    id: "openai-main/org/model-a",
    upstreamId: "org/model-a",
    providerAccountId: "provider-1",
    providerAccountSlug: "openai-main",
    name: "org/model-a",
    ownedBy: "example",
    createdAt: "2023-11-14T22:13:20.000Z",
    locality: "cloud",
    capabilities: {
      chat: null,
      embeddings: null,
      streaming: null,
      tools: null,
      vision: null,
      reasoning: null,
    },
    metadata: { context_length: 32_768 },
  });
});

test("supports local OpenAI-compatible runtimes without an API key", async () => {
  let authorization: string | null = "not-called";
  const fetch: FetchLike = async (_input, init) => {
    authorization = new Headers(init?.headers).get("authorization");
    return Response.json({ data: [] });
  };
  const adapter = new OpenAICompatibleAdapter({ fetch });

  const result = await adapter.discoverModels({
    ...account,
    baseUrl: "http://127.0.0.1:1234/v1",
    apiKey: null,
    locality: "local",
  });

  assert.equal(authorization, null);
  assert.deepEqual(result.models, []);
});

test("connection test returns structured HTTP failures without leaking the key", async () => {
  const adapter = new OpenAICompatibleAdapter({
    fetch: async () => new Response("unauthorized", { status: 401 }),
  });
  const result = await adapter.testConnection(account);

  assert.equal(result.ok, false);
  assert.deepEqual(result.error, {
    code: "PROVIDER_HTTP_ERROR",
    message: "Provider returned HTTP 401 while fetching models",
    status: 401,
  });
  assert.equal(JSON.stringify(result).includes("secret-key"), false);
});

test("connection test enforces account request timeout", async () => {
  const fetch: FetchLike = async (_input, init) =>
    await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), {
        once: true,
      });
    });
  const adapter = new OpenAICompatibleAdapter({ fetch });

  const result = await adapter.testConnection({ ...account, timeoutMs: 5 });

  assert.equal(result.ok, false);
  assert.equal(result.error?.code, "PROVIDER_TIMEOUT");
});

test("normalizes URLs and generates deterministic account-scoped model IDs", () => {
  assert.equal(normalizeBaseUrl(" https://example.test/v1///?ignored=yes#hash "), "https://example.test/v1");
  assert.equal(createPublicModelId(" My Provider ", "/team/model"), "my-provider/team/model");
});
