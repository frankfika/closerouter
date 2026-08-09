import {
  UNKNOWN_CAPABILITIES,
  appendUrlPath,
  authorizationHeaders,
  createPublicModelId,
  fetchJson,
  normalizeEndpoint,
  normalizeProviderSlug,
  providerLocality,
  runConnectionTest,
  stringOrNull,
  unixTimestampToIso,
  ProviderRequestError,
} from "./shared.js";
import type {
  FetchLike,
  ModelDiscoveryResult,
  NormalizedModel,
  ProviderAccount,
  ProviderAdapter,
} from "./types.js";

interface OpenAIModelRecord {
  id: string;
  object?: unknown;
  created?: unknown;
  owned_by?: unknown;
  [key: string]: unknown;
}

export interface OpenAICompatibleAdapterOptions {
  fetch?: FetchLike;
  now?: () => Date;
}

export class OpenAICompatibleAdapter implements ProviderAdapter {
  readonly kind = "openai-compatible" as const;
  protected readonly fetchImpl: FetchLike;
  protected readonly now: () => Date;

  constructor(options: OpenAICompatibleAdapterOptions = {}) {
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.now = options.now ?? (() => new Date());
  }

  async discoverModels(account: ProviderAccount): Promise<ModelDiscoveryResult> {
    const payload = await fetchJson(
      this.fetchImpl,
      appendUrlPath(account.baseUrl, "models"),
      account,
    );
    if (!isRecord(payload) || !Array.isArray(payload.data)) {
      throw new ProviderRequestError("Provider model response must contain a data array", {
        code: "INVALID_PROVIDER_RESPONSE",
      });
    }

    const models = payload.data.map((value, index) => {
      if (!isRecord(value) || typeof value.id !== "string" || !value.id.trim()) {
        throw new ProviderRequestError(`Provider model at index ${index} has no valid ID`, {
          code: "INVALID_PROVIDER_RESPONSE",
        });
      }
      return this.normalizeModel(account, value as OpenAIModelRecord);
    });
    return { models, fetchedAt: this.now().toISOString() };
  }

  testConnection(account: ProviderAccount) {
    return runConnectionTest(() => this.discoverModels(account));
  }

  getOpenAIRequestUrl(account: ProviderAccount, endpoint: string): string {
    return appendUrlPath(account.baseUrl, normalizeEndpoint(endpoint));
  }

  getRequestHeaders(account: ProviderAccount): Headers {
    return authorizationHeaders(account);
  }

  protected normalizeModel(account: ProviderAccount, model: OpenAIModelRecord): NormalizedModel {
    const { id: _id, object: _object, created: _created, owned_by: _ownedBy, ...metadata } = model;
    return {
      id: createPublicModelId(account.slug, model.id),
      upstreamId: model.id,
      providerAccountId: account.id,
      providerAccountSlug: normalizeProviderSlug(account.slug),
      name: model.id,
      ownedBy: stringOrNull(model.owned_by),
      createdAt: unixTimestampToIso(model.created),
      locality: providerLocality(account, "cloud"),
      capabilities: { ...UNKNOWN_CAPABILITIES },
      metadata,
    };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
