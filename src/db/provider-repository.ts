import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { NewProviderAccount, ProviderAccount } from "../domain/provider.js";
import { bool, nullableString, type SqlRow } from "./rows.js";

export class ProviderRepository {
  constructor(private readonly db: DatabaseSync) {}

  create(input: NewProviderAccount): ProviderAccount {
    const now = new Date().toISOString();
    const id = input.id ?? randomUUID();
    this.db.prepare(`
      INSERT INTO provider_accounts (
        id, slug, adapter_type, base_url, encrypted_secret, enabled, locality,
        request_timeout_ms, max_concurrency, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      input.slug,
      input.adapterType,
      input.baseUrl,
      input.encryptedSecret ?? null,
      input.enabled === false ? 0 : 1,
      input.locality ?? "cloud",
      input.requestTimeoutMs ?? 60_000,
      input.maxConcurrency ?? 8,
      now,
      now,
    );
    return this.getById(id)!;
  }

  getById(id: string): ProviderAccount | null {
    const row = this.db.prepare("SELECT * FROM provider_accounts WHERE id = ?").get(id);
    return row ? mapProvider(row as SqlRow) : null;
  }

  getBySlug(slug: string): ProviderAccount | null {
    const row = this.db.prepare("SELECT * FROM provider_accounts WHERE slug = ?").get(slug);
    return row ? mapProvider(row as SqlRow) : null;
  }

  list(): ProviderAccount[] {
    return this.db.prepare("SELECT * FROM provider_accounts ORDER BY slug")
      .all().map((row) => mapProvider(row as SqlRow));
  }

  update(
    id: string,
    patch: Partial<Omit<NewProviderAccount, "id">>,
  ): ProviderAccount | null {
    const current = this.getById(id);
    if (!current) return null;
    this.db.prepare(`
      UPDATE provider_accounts SET
        slug = ?, adapter_type = ?, base_url = ?, encrypted_secret = ?,
        enabled = ?, locality = ?, request_timeout_ms = ?, max_concurrency = ?,
        updated_at = ?
      WHERE id = ?
    `).run(
      patch.slug ?? current.slug,
      patch.adapterType ?? current.adapterType,
      patch.baseUrl ?? current.baseUrl,
      patch.encryptedSecret === undefined ? current.encryptedSecret : patch.encryptedSecret,
      (patch.enabled ?? current.enabled) ? 1 : 0,
      patch.locality ?? current.locality,
      patch.requestTimeoutMs ?? current.requestTimeoutMs,
      patch.maxConcurrency ?? current.maxConcurrency,
      new Date().toISOString(),
      id,
    );
    return this.getById(id);
  }
}

function mapProvider(row: SqlRow): ProviderAccount {
  return {
    id: String(row.id),
    slug: String(row.slug),
    adapterType: String(row.adapter_type),
    baseUrl: String(row.base_url),
    encryptedSecret: nullableString(row.encrypted_secret),
    enabled: bool(row.enabled),
    locality: String(row.locality) as ProviderAccount["locality"],
    requestTimeoutMs: Number(row.request_timeout_ms),
    maxConcurrency: Number(row.max_concurrency),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}
