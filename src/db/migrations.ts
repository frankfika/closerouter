import type { DatabaseSync } from "node:sqlite";

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const migrations: Migration[] = [
  {
    version: 1,
    name: "initial_catalog_and_ledger",
    sql: `
      CREATE TABLE provider_accounts (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        adapter_type TEXT NOT NULL,
        base_url TEXT NOT NULL,
        encrypted_secret TEXT,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        locality TEXT NOT NULL CHECK (locality IN ('local', 'lan', 'cloud')),
        request_timeout_ms INTEGER NOT NULL CHECK (request_timeout_ms > 0),
        max_concurrency INTEGER NOT NULL CHECK (max_concurrency > 0),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE deployments (
        id TEXT PRIMARY KEY,
        provider_account_id TEXT NOT NULL REFERENCES provider_accounts(id),
        public_model_id TEXT NOT NULL UNIQUE,
        upstream_model_id TEXT NOT NULL,
        capabilities_json TEXT NOT NULL DEFAULT '{}',
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        discovery_source TEXT NOT NULL,
        discovered_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        availability TEXT NOT NULL CHECK (availability IN ('available', 'unavailable')),
        capability_source TEXT NOT NULL,
        raw_metadata_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (provider_account_id, upstream_model_id)
      ) STRICT;
      CREATE INDEX deployments_provider_idx ON deployments(provider_account_id);
      CREATE INDEX deployments_available_idx ON deployments(availability, enabled);

      CREATE TABLE virtual_keys (
        id TEXT PRIMARY KEY,
        prefix TEXT NOT NULL UNIQUE,
        secret_hash TEXT NOT NULL,
        label TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        expires_at TEXT,
        default_client_id TEXT,
        default_project_id TEXT,
        allowed_models_json TEXT,
        created_at TEXT NOT NULL,
        last_used_at TEXT
      ) STRICT;

      CREATE TABLE ledger_requests (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        virtual_key_id TEXT REFERENCES virtual_keys(id),
        client_id TEXT,
        project_id TEXT,
        endpoint TEXT NOT NULL,
        stream INTEGER NOT NULL CHECK (stream IN (0, 1)),
        requested_model TEXT NOT NULL,
        resolved_model TEXT,
        mode TEXT NOT NULL,
        routing_policy TEXT,
        status TEXT NOT NULL,
        response_status INTEGER,
        normalized_error TEXT,
        cancellation_source TEXT,
        tags_json TEXT NOT NULL DEFAULT '{}',
        received_at TEXT NOT NULL,
        completed_at TEXT
      ) STRICT;
      CREATE INDEX ledger_requests_received_idx ON ledger_requests(received_at);
      CREATE INDEX ledger_requests_project_idx ON ledger_requests(project_id, received_at);
      CREATE INDEX ledger_requests_model_idx ON ledger_requests(requested_model, received_at);

      CREATE TABLE ledger_attempts (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL REFERENCES ledger_requests(id),
        branch_id TEXT NOT NULL,
        deployment_id TEXT REFERENCES deployments(id),
        ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
        upstream_model TEXT NOT NULL,
        locality TEXT NOT NULL,
        start_reason TEXT NOT NULL,
        retry_reason TEXT,
        fallback_reason TEXT,
        outcome TEXT NOT NULL,
        upstream_status INTEGER,
        cancellation_observed INTEGER NOT NULL DEFAULT 0 CHECK (cancellation_observed IN (0, 1)),
        started_at TEXT NOT NULL,
        response_started_at TEXT,
        completed_at TEXT,
        UNIQUE (request_id, branch_id, ordinal)
      ) STRICT;
      CREATE INDEX ledger_attempts_request_idx ON ledger_attempts(request_id, branch_id, ordinal);
      CREATE INDEX ledger_attempts_deployment_idx ON ledger_attempts(deployment_id, started_at);

      CREATE TABLE usage_facts (
        id TEXT PRIMARY KEY,
        attempt_id TEXT NOT NULL REFERENCES ledger_attempts(id),
        kind TEXT NOT NULL CHECK (kind IN ('token', 'unit', 'performance')),
        dimension TEXT NOT NULL,
        value_decimal TEXT,
        unit TEXT NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('provider_reported', 'runtime_reported', 'locally_estimated', 'unavailable')),
        estimator_id TEXT,
        replaces_fact_id TEXT REFERENCES usage_facts(id),
        observed_at TEXT NOT NULL,
        CHECK (source = 'unavailable' OR value_decimal IS NOT NULL),
        CHECK (source != 'unavailable' OR value_decimal IS NULL)
      ) STRICT;
      CREATE UNIQUE INDEX usage_fact_replacement_idx
        ON usage_facts(replaces_fact_id) WHERE replaces_fact_id IS NOT NULL;
      CREATE INDEX usage_facts_attempt_idx ON usage_facts(attempt_id, dimension, observed_at);

      CREATE TABLE cost_entries (
        id TEXT PRIMARY KEY,
        attempt_id TEXT NOT NULL REFERENCES ledger_attempts(id),
        category TEXT NOT NULL,
        amount_decimal TEXT NOT NULL,
        currency TEXT NOT NULL,
        quantity_decimal TEXT,
        unit TEXT,
        rate_decimal TEXT,
        pricing_rule_id TEXT,
        source TEXT NOT NULL,
        confidence TEXT,
        effective_at TEXT NOT NULL,
        reverses_entry_id TEXT REFERENCES cost_entries(id)
      ) STRICT;
      CREATE UNIQUE INDEX cost_reversal_idx
        ON cost_entries(reverses_entry_id) WHERE reverses_entry_id IS NOT NULL;
      CREATE INDEX cost_entries_attempt_idx ON cost_entries(attempt_id, effective_at);

      CREATE TABLE routing_events (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL REFERENCES ledger_requests(id),
        attempt_id TEXT REFERENCES ledger_attempts(id),
        sequence INTEGER NOT NULL CHECK (sequence >= 0),
        event_type TEXT NOT NULL,
        reason_code TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        occurred_at TEXT NOT NULL,
        UNIQUE (request_id, sequence)
      ) STRICT;
      CREATE INDEX routing_events_request_idx ON routing_events(request_id, sequence);
    `,
  },
];

export function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    ) STRICT;
  `);

  const applied = db.prepare("SELECT 1 FROM schema_migrations WHERE version = ?");
  const record = db.prepare(
    "INSERT INTO schema_migrations(version, name, applied_at) VALUES (?, ?, ?)",
  );

  for (const migration of migrations) {
    if (applied.get(migration.version)) continue;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(migration.sql);
      record.run(migration.version, migration.name, new Date().toISOString());
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}
