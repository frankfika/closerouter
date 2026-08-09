import type { IncomingHttpHeaders } from "node:http";

export type Locality = "same_host" | "private_lan" | "public_cloud";

export interface VisibleModel {
  id: string;
  created: number;
  ownedBy: string;
  capabilities: string[];
  available: boolean;
  locality: Locality;
  kind: "deployment" | "alias";
}

export interface ResolvedDeployment {
  deploymentId: string;
  providerAccountId: string;
  providerSlug: string;
  publicModelId: string;
  upstreamModelId: string;
  baseUrl: string;
  apiKey?: string;
  locality: Locality;
  adapterType: "openai-compatible" | "ollama";
}

export interface AuthenticatedKey {
  id: string;
  label: string;
}

export interface RequestAttribution {
  requestId: string;
  virtualKeyId: string;
  client: string | undefined;
  project: string | undefined;
  session: string | undefined;
  endpoint: string;
  requestedModel: string;
  stream: boolean;
  startedAt: string;
}

export interface AttemptStart {
  requestId: string;
  deployment: ResolvedDeployment;
  startedAt: string;
}

export interface AttemptFinish {
  requestId: string;
  deploymentId: string;
  status: "succeeded" | "failed" | "cancelled";
  upstreamStatus?: number;
  firstByteAt?: string;
  completedAt: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  reasoningTokens?: number;
  usageSource: "provider_reported" | "runtime_reported" | "locally_estimated" | "unavailable";
  errorCategory?: string;
}

export interface GatewayRuntime {
  authenticateVirtualKey(rawKey: string): Promise<AuthenticatedKey | null>;
  listVisibleModels(key: AuthenticatedKey): Promise<VisibleModel[]>;
  resolveDeployment(model: string, key: AuthenticatedKey): Promise<ResolvedDeployment | null>;
  beginRequest(attribution: RequestAttribution): Promise<void>;
  beginAttempt(attempt: AttemptStart): Promise<void>;
  finishAttempt(attempt: AttemptFinish): Promise<void>;
  finishRequest(requestId: string, status: "succeeded" | "failed" | "cancelled", errorCategory?: string): Promise<void>;
}

export interface ProviderView {
  id: string;
  slug: string;
  adapterType: "openai-compatible" | "ollama";
  baseUrl: string;
  enabled: boolean;
  locality: "local" | "lan" | "cloud";
  hasApiKey: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProviderInput {
  slug: string;
  adapterType: "openai-compatible" | "ollama";
  baseUrl: string;
  apiKey?: string;
  locality: "local" | "lan" | "cloud";
}

export interface ControlPlaneRuntime extends GatewayRuntime {
  listProviders(): Promise<ProviderView[]>;
  createProvider(input: CreateProviderInput): Promise<ProviderView>;
  refreshProviderModels(providerId: string): Promise<{ providerId: string; modelCount: number; fetchedAt: string }>;
  listDeploymentsForAdmin(): Promise<unknown[]>;
  usageSummary(): Promise<Record<string, unknown>>;
  monthlyUsage(month?: string): Promise<Record<string, unknown>>;
  recentRequests(limit: number): Promise<unknown[]>;
  createVirtualKey(label: string): Promise<{ id: string; label: string; key: string; createdAt: string }>;
}

export interface ParsedGatewayRequest {
  headers: IncomingHttpHeaders;
  body: Record<string, unknown>;
  rawBody: Buffer;
}
