export type ProviderLocality = "cloud" | "lan" | "local";

export type ProviderKind = "openai-compatible" | "ollama";

/**
 * Runtime configuration for one provider account. Secrets are deliberately not
 * repeated in discovery results or errors.
 */
export interface ProviderAccount {
  id: string;
  slug: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey?: string | null;
  timeoutMs?: number;
  locality?: ProviderLocality;
}

export interface ModelCapabilities {
  chat: boolean | null;
  embeddings: boolean | null;
  streaming: boolean | null;
  tools: boolean | null;
  vision: boolean | null;
  reasoning: boolean | null;
}

export interface NormalizedModel {
  /** Stable client-facing ID: `<provider account slug>/<upstream ID>`. */
  id: string;
  upstreamId: string;
  providerAccountId: string;
  providerAccountSlug: string;
  name: string;
  ownedBy: string | null;
  createdAt: string | null;
  locality: ProviderLocality;
  capabilities: ModelCapabilities;
  metadata: Readonly<Record<string, unknown>>;
}

export interface ModelDiscoveryResult {
  models: NormalizedModel[];
  fetchedAt: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  modelCount?: number;
  error?: {
    code: string;
    message: string;
    status?: number;
  };
}

export interface ProviderAdapter {
  readonly kind: ProviderKind;
  discoverModels(account: ProviderAccount): Promise<ModelDiscoveryResult>;
  testConnection(account: ProviderAccount): Promise<ConnectionTestResult>;
  /** Resolve an OpenAI-compatible endpoint such as `/chat/completions`. */
  getOpenAIRequestUrl(account: ProviderAccount, endpoint: string): string;
  getRequestHeaders(account: ProviderAccount): Headers;
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;
