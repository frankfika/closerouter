export interface VirtualKey {
  id: string;
  prefix: string;
  secretHash: string;
  label: string;
  enabled: boolean;
  expiresAt: string | null;
  defaultClientId: string | null;
  defaultProjectId: string | null;
  allowedModels: string[] | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface NewVirtualKey {
  id?: string;
  prefix: string;
  /** A one-way hash. Repositories deliberately do not accept a raw key. */
  secretHash: string;
  label: string;
  enabled?: boolean;
  expiresAt?: string | null;
  defaultClientId?: string | null;
  defaultProjectId?: string | null;
  allowedModels?: string[] | null;
}
