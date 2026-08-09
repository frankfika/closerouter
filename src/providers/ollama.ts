import {
  UNKNOWN_CAPABILITIES,
  appendUrlPath,
  authorizationHeaders,
  createPublicModelId,
  fetchJson,
  normalizeBaseUrl,
  normalizeEndpoint,
  normalizeProviderSlug,
  providerLocality,
  runConnectionTest,
  stringOrNull,
  ProviderRequestError,
} from "./shared.js";
import type {
  FetchLike,
  ModelDiscoveryResult,
  NormalizedModel,
  ProviderAccount,
  ProviderAdapter,
} from "./types.js";

interface OllamaModelRecord {
  name?: unknown;
  model?: unknown;
  modified_at?: unknown;
  size?: unknown;
  digest?: unknown;
  details?: unknown;
  [key: string]: unknown;
}

export interface OllamaAdapterOptions {
  fetch?: FetchLike;
  now?: () => Date;
}

export class OllamaAdapter implements ProviderAdapter {
  readonly kind = "ollama" as const;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => Date;

  constructor(options: OllamaAdapterOptions = {}) {
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.now = options.now ?? (() => new Date());
  }

  async discoverModels(account: ProviderAccount): Promise<ModelDiscoveryResult> {
    const payload = await fetchJson(
      this.fetchImpl,
      appendUrlPath(ollamaRuntimeBaseUrl(account.baseUrl), "api/tags"),
      account,
    );
    if (!isRecord(payload) || !Array.isArray(payload.models)) {
      throw new ProviderRequestError("Ollama model response must contain a models array", {
        code: "INVALID_PROVIDER_RESPONSE",
      });
    }

    const models = payload.models.map((value, index) => {
      if (!isRecord(value)) {
        throw invalidOllamaModel(index);
      }
      const model = value as OllamaModelRecord;
      const upstreamId = stringOrNull(model.model) ?? stringOrNull(model.name);
      if (!upstreamId) throw invalidOllamaModel(index);
      return normalizeOllamaModel(account, upstreamId, model);
    });
    return { models, fetchedAt: this.now().toISOString() };
  }

  testConnection(account: ProviderAccount) {
    return runConnectionTest(() => this.discoverModels(account));
  }

  getOpenAIRequestUrl(account: ProviderAccount, endpoint: string): string {
    const normalized = normalizeEndpoint(endpoint).replace(/^v1\/+/, "");
    return appendUrlPath(ollamaRuntimeBaseUrl(account.baseUrl), `v1/${normalized}`);
  }

  getRequestHeaders(account: ProviderAccount): Headers {
    return authorizationHeaders(account);
  }
}

/** Accept both the native runtime root and an OpenAI-style `/v1` base URL. */
export function ollamaRuntimeBaseUrl(baseUrl: string): string {
  const normalized = normalizeBaseUrl(baseUrl);
  return normalized.replace(/\/(?:v1|api)$/i, "");
}

function normalizeOllamaModel(
  account: ProviderAccount,
  upstreamId: string,
  model: OllamaModelRecord,
): NormalizedModel {
  const { name: _name, model: _model, modified_at, ...metadata } = model;
  return {
    id: createPublicModelId(account.slug, upstreamId),
    upstreamId,
    providerAccountId: account.id,
    providerAccountSlug: normalizeProviderSlug(account.slug),
    name: stringOrNull(model.name) ?? upstreamId,
    ownedBy: "ollama",
    createdAt: parseIsoDate(modified_at),
    locality: providerLocality(account, "local"),
    // `/api/tags` does not reliably distinguish chat and embedding models.
    // Keep capabilities unknown until richer probing (for example `/api/show`)
    // confirms them instead of advertising a false capability.
    capabilities: { ...UNKNOWN_CAPABILITIES },
    metadata,
  };
}

function parseIsoDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? null : new Date(timestamp).toISOString();
}

function invalidOllamaModel(index: number): ProviderRequestError {
  return new ProviderRequestError(`Ollama model at index ${index} has no valid ID`, {
    code: "INVALID_PROVIDER_RESPONSE",
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
