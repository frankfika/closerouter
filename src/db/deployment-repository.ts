import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Deployment, DiscoveredModel } from "../domain/provider.js";
import { inTransaction } from "./database.js";
import { bool, jsonObject, type SqlRow } from "./rows.js";

export class DeploymentRepository {
  constructor(private readonly db: DatabaseSync) {}

  /** Applies one successful discovery snapshot atomically. Never call this for a failed fetch. */
  applyDiscoverySnapshot(
    providerAccountId: string,
    models: readonly DiscoveredModel[],
    options: { source?: string; observedAt?: string } = {},
  ): Deployment[] {
    const provider = this.db.prepare(
      "SELECT slug FROM provider_accounts WHERE id = ?",
    ).get(providerAccountId) as SqlRow | undefined;
    if (!provider) throw new Error(`Unknown provider account: ${providerAccountId}`);

    const source = options.source ?? "provider_api";
    const observedAt = options.observedAt ?? new Date().toISOString();
    const seen = new Set<string>();
    for (const model of models) {
      if (!model.upstreamModelId || seen.has(model.upstreamModelId)) {
        throw new Error(`Duplicate or empty upstream model id: ${model.upstreamModelId}`);
      }
      seen.add(model.upstreamModelId);
    }

    inTransaction(this.db, () => {
      this.db.prepare(`
        UPDATE deployments SET availability = 'unavailable', updated_at = ?
        WHERE provider_account_id = ?
      `).run(observedAt, providerAccountId);

      const upsert = this.db.prepare(`
        INSERT INTO deployments (
          id, provider_account_id, public_model_id, upstream_model_id,
          capabilities_json, enabled, discovery_source, discovered_at,
          last_seen_at, availability, capability_source, raw_metadata_json,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 'available', ?, ?, ?, ?)
        ON CONFLICT(provider_account_id, upstream_model_id) DO UPDATE SET
          public_model_id = excluded.public_model_id,
          capabilities_json = excluded.capabilities_json,
          discovery_source = excluded.discovery_source,
          last_seen_at = excluded.last_seen_at,
          availability = 'available',
          capability_source = excluded.capability_source,
          raw_metadata_json = excluded.raw_metadata_json,
          updated_at = excluded.updated_at
      `);
      for (const model of models) {
        upsert.run(
          randomUUID(),
          providerAccountId,
          model.publicModelId ?? `${String(provider.slug)}/${model.upstreamModelId}`,
          model.upstreamModelId,
          JSON.stringify(model.capabilities ?? {}),
          source,
          observedAt,
          observedAt,
          model.capabilitySource ?? source,
          model.rawMetadata === undefined ? null : JSON.stringify(model.rawMetadata),
          observedAt,
          observedAt,
        );
      }
    });
    return this.listByProvider(providerAccountId);
  }

  getByPublicModelId(publicModelId: string): Deployment | null {
    const row = this.db.prepare("SELECT * FROM deployments WHERE public_model_id = ?")
      .get(publicModelId);
    return row ? mapDeployment(row as SqlRow) : null;
  }

  listByProvider(providerAccountId: string): Deployment[] {
    return this.db.prepare(`
      SELECT * FROM deployments WHERE provider_account_id = ? ORDER BY public_model_id
    `).all(providerAccountId).map((row) => mapDeployment(row as SqlRow));
  }

  listAvailable(): Deployment[] {
    return this.db.prepare(`
      SELECT d.* FROM deployments d
      JOIN provider_accounts p ON p.id = d.provider_account_id
      WHERE d.enabled = 1 AND d.availability = 'available' AND p.enabled = 1
      ORDER BY d.public_model_id
    `).all().map((row) => mapDeployment(row as SqlRow));
  }

  setEnabled(id: string, enabled: boolean): boolean {
    return this.db.prepare(
      "UPDATE deployments SET enabled = ?, updated_at = ? WHERE id = ?",
    ).run(enabled ? 1 : 0, new Date().toISOString(), id).changes === 1;
  }
}

function mapDeployment(row: SqlRow): Deployment {
  return {
    id: String(row.id),
    providerAccountId: String(row.provider_account_id),
    publicModelId: String(row.public_model_id),
    upstreamModelId: String(row.upstream_model_id),
    capabilities: jsonObject(row.capabilities_json, {}),
    enabled: bool(row.enabled),
    discoverySource: String(row.discovery_source),
    discoveredAt: String(row.discovered_at),
    lastSeenAt: String(row.last_seen_at),
    availability: String(row.availability) as Deployment["availability"],
    capabilitySource: String(row.capability_source),
    rawMetadata: row.raw_metadata_json == null ? null : JSON.parse(String(row.raw_metadata_json)),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}
