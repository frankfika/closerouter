import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { NewVirtualKey, VirtualKey } from "../domain/virtual-key.js";
import { bool, nullableString, type SqlRow } from "./rows.js";

const HASH_PREFIX = "hmac-sha256:";

/** Virtual keys are high-entropy secrets, so a peppered HMAC is suitable and fast to verify. */
export function hashVirtualKey(rawKey: string, pepper: string): string {
  if (!rawKey || !pepper) throw new Error("rawKey and pepper are required");
  return HASH_PREFIX + createHmac("sha256", pepper).update(rawKey).digest("hex");
}

export function verifyVirtualKey(rawKey: string, storedHash: string, pepper: string): boolean {
  const candidate = Buffer.from(hashVirtualKey(rawKey, pepper));
  const stored = Buffer.from(storedHash);
  return candidate.length === stored.length && timingSafeEqual(candidate, stored);
}

export function virtualKeyPrefix(rawKey: string): string {
  if (!/^cr_(?:live|test)_[A-Za-z0-9_-]{8,}$/.test(rawKey)) {
    throw new Error("Invalid CloseRouter key format");
  }
  return rawKey.slice(0, 20);
}

export class VirtualKeyRepository {
  constructor(private readonly db: DatabaseSync) {}

  /** Only accepts a precomputed hash; a raw virtual key cannot cross this boundary. */
  create(input: NewVirtualKey): VirtualKey {
    if (!input.secretHash.startsWith(HASH_PREFIX)) {
      throw new Error("secretHash must be produced by hashVirtualKey");
    }
    const id = input.id ?? randomUUID();
    this.db.prepare(`
      INSERT INTO virtual_keys (
        id, prefix, secret_hash, label, enabled, expires_at, default_client_id,
        default_project_id, allowed_models_json, created_at, last_used_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
    `).run(
      id,
      input.prefix,
      input.secretHash,
      input.label,
      input.enabled === false ? 0 : 1,
      input.expiresAt ?? null,
      input.defaultClientId ?? null,
      input.defaultProjectId ?? null,
      input.allowedModels == null ? null : JSON.stringify(input.allowedModels),
      new Date().toISOString(),
    );
    return this.getById(id)!;
  }

  getById(id: string): VirtualKey | null {
    const row = this.db.prepare("SELECT * FROM virtual_keys WHERE id = ?").get(id);
    return row ? mapVirtualKey(row as SqlRow) : null;
  }

  getByPrefix(prefix: string): VirtualKey | null {
    const row = this.db.prepare("SELECT * FROM virtual_keys WHERE prefix = ?").get(prefix);
    return row ? mapVirtualKey(row as SqlRow) : null;
  }

  authenticate(rawKey: string, pepper: string, now = new Date()): VirtualKey | null {
    let prefix: string;
    try {
      prefix = virtualKeyPrefix(rawKey);
    } catch {
      return null;
    }
    const key = this.getByPrefix(prefix);
    if (!key || !key.enabled || (key.expiresAt && key.expiresAt <= now.toISOString())) return null;
    return verifyVirtualKey(rawKey, key.secretHash, pepper) ? key : null;
  }

  touchLastUsed(id: string, at = new Date().toISOString()): void {
    this.db.prepare("UPDATE virtual_keys SET last_used_at = ? WHERE id = ?").run(at, id);
  }

  setEnabled(id: string, enabled: boolean): boolean {
    return this.db.prepare("UPDATE virtual_keys SET enabled = ? WHERE id = ?")
      .run(enabled ? 1 : 0, id).changes === 1;
  }

  list(): VirtualKey[] {
    return this.db.prepare("SELECT * FROM virtual_keys ORDER BY created_at DESC")
      .all().map((row) => mapVirtualKey(row as SqlRow));
  }
}

function mapVirtualKey(row: SqlRow): VirtualKey {
  return {
    id: String(row.id),
    prefix: String(row.prefix),
    secretHash: String(row.secret_hash),
    label: String(row.label),
    enabled: bool(row.enabled),
    expiresAt: nullableString(row.expires_at),
    defaultClientId: nullableString(row.default_client_id),
    defaultProjectId: nullableString(row.default_project_id),
    allowedModels: row.allowed_models_json == null
      ? null
      : JSON.parse(String(row.allowed_models_json)) as string[],
    createdAt: String(row.created_at),
    lastUsedAt: nullableString(row.last_used_at),
  };
}
