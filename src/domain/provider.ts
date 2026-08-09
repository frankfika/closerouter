export const PROVIDER_LOCALITIES = ["local", "lan", "cloud"] as const;
export type ProviderLocality = (typeof PROVIDER_LOCALITIES)[number];

export interface ProviderAccount {
  id: string;
  slug: string;
  adapterType: string;
  baseUrl: string;
  encryptedSecret: string | null;
  enabled: boolean;
  locality: ProviderLocality;
  requestTimeoutMs: number;
  maxConcurrency: number;
  createdAt: string;
  updatedAt: string;
}

export interface NewProviderAccount {
  id?: string;
  slug: string;
  adapterType: string;
  baseUrl: string;
  encryptedSecret?: string | null;
  enabled?: boolean;
  locality?: ProviderLocality;
  requestTimeoutMs?: number;
  maxConcurrency?: number;
}

export interface DiscoveredModel {
  upstreamModelId: string;
  publicModelId?: string;
  capabilities?: object;
  rawMetadata?: unknown;
  capabilitySource?: string;
}

export type DeploymentAvailability = "available" | "unavailable";

export interface Deployment {
  id: string;
  providerAccountId: string;
  publicModelId: string;
  upstreamModelId: string;
  capabilities: Record<string, unknown>;
  enabled: boolean;
  discoverySource: string;
  discoveredAt: string;
  lastSeenAt: string;
  availability: DeploymentAvailability;
  capabilitySource: string;
  rawMetadata: unknown;
  createdAt: string;
  updatedAt: string;
}
