import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AppConfig } from "../config.js";
import {
  DeploymentRepository,
  hashVirtualKey,
  LedgerRepository,
  ProviderRepository,
  VirtualKeyRepository,
  virtualKeyPrefix,
} from "../db/index.js";
import type { Deployment, ProviderAccount as StoredProvider } from "../domain/index.js";
import type {
  AttemptFinish,
  AttemptStart,
  AuthenticatedKey,
  ControlPlaneRuntime,
  CreateProviderInput,
  ProviderView,
  RequestAttribution,
  ResolvedDeployment,
  VisibleModel,
} from "../gateway/contracts.js";
import {
  OllamaAdapter,
  OpenAICompatibleAdapter,
  type ProviderAccount as RuntimeProvider,
  type ProviderAdapter,
  type ProviderKind,
} from "../providers/index.js";
import { decryptSecret, encryptSecret } from "../security/secrets.js";

function gatewayLocality(locality: StoredProvider["locality"]): ResolvedDeployment["locality"] {
  return locality === "local" ? "same_host" : locality === "lan" ? "private_lan" : "public_cloud";
}

function capabilityList(value: Record<string, unknown>): string[] {
  return Object.entries(value).filter(([, enabled]) => enabled === true).map(([name]) => name);
}

export class SqliteRuntime implements ControlPlaneRuntime {
  private readonly providers: ProviderRepository;
  private readonly deployments: DeploymentRepository;
  private readonly virtualKeys: VirtualKeyRepository;
  private readonly ledger: LedgerRepository;
  private readonly attemptIds = new Map<string, string>();
  private readonly adapters: Record<ProviderKind, ProviderAdapter> = {
    "openai-compatible": new OpenAICompatibleAdapter(),
    ollama: new OllamaAdapter(),
  };

  constructor(
    private readonly db: DatabaseSync,
    private readonly config: AppConfig,
  ) {
    this.providers = new ProviderRepository(db);
    this.deployments = new DeploymentRepository(db);
    this.virtualKeys = new VirtualKeyRepository(db);
    this.ledger = new LedgerRepository(db);
    this.bootstrapVirtualKey();
  }

  private bootstrapVirtualKey(): void {
    if (!this.config.bootstrapKey || this.virtualKeys.list().length > 0) return;
    this.virtualKeys.create({
      prefix: virtualKeyPrefix(this.config.bootstrapKey),
      secretHash: hashVirtualKey(this.config.bootstrapKey, this.config.keyPepper),
      label: "bootstrap",
    });
  }

  async authenticateVirtualKey(rawKey: string): Promise<AuthenticatedKey | null> {
    const key = this.virtualKeys.authenticate(rawKey, this.config.keyPepper);
    if (!key) return null;
    this.virtualKeys.touchLastUsed(key.id);
    return { id: key.id, label: key.label };
  }

  async listVisibleModels(_key: AuthenticatedKey): Promise<VisibleModel[]> {
    return this.deployments.listAvailable().map((deployment) => {
      const provider = this.requiredProvider(deployment.providerAccountId);
      return {
        id: deployment.publicModelId,
        created: Math.floor(Date.parse(deployment.discoveredAt) / 1000),
        ownedBy: provider.slug,
        capabilities: capabilityList(deployment.capabilities),
        available: deployment.availability === "available" && deployment.enabled,
        locality: gatewayLocality(provider.locality),
        kind: "deployment",
      };
    });
  }

  async resolveDeployment(model: string, _key: AuthenticatedKey): Promise<ResolvedDeployment | null> {
    const deployment = this.deployments.getByPublicModelId(model);
    if (!deployment || !deployment.enabled || deployment.availability !== "available") return null;
    const provider = this.requiredProvider(deployment.providerAccountId);
    if (!provider.enabled) return null;
    return this.resolvedDeployment(deployment, provider);
  }

  async beginRequest(input: RequestAttribution): Promise<void> {
    this.ledger.createRequest({
      id: input.requestId,
      sessionId: input.session ?? null,
      virtualKeyId: input.virtualKeyId,
      clientId: input.client ?? null,
      projectId: input.project ?? null,
      endpoint: input.endpoint,
      stream: input.stream,
      requestedModel: input.requestedModel,
      receivedAt: input.startedAt,
    });
    this.ledger.appendRoutingEvent({ requestId: input.requestId, eventType: "catalog_resolved" });
  }

  async beginAttempt(input: AttemptStart): Promise<void> {
    const attempt = this.ledger.createAttempt({
      requestId: input.requestId,
      deploymentId: input.deployment.deploymentId,
      ordinal: 0,
      upstreamModel: input.deployment.upstreamModelId,
      locality: input.deployment.locality,
      startReason: "primary",
      startedAt: input.startedAt,
    });
    this.attemptIds.set(`${input.requestId}:${input.deployment.deploymentId}`, attempt.id);
    this.ledger.appendRoutingEvent({
      requestId: input.requestId,
      attemptId: attempt.id,
      eventType: "attempt_started",
      metadata: { deploymentId: input.deployment.deploymentId },
    });
  }

  async finishAttempt(input: AttemptFinish): Promise<void> {
    const mapKey = `${input.requestId}:${input.deploymentId}`;
    const attemptId = this.attemptIds.get(mapKey);
    if (!attemptId) throw new Error(`Missing attempt for ${mapKey}`);
    this.ledger.completeAttempt(attemptId, {
      outcome: input.status,
      upstreamStatus: input.upstreamStatus ?? null,
      responseStartedAt: input.firstByteAt ?? null,
      completedAt: input.completedAt,
      cancellationObserved: input.status === "cancelled",
    });
    const facts: Array<[string, number | undefined]> = [
      ["input_tokens", input.inputTokens],
      ["output_tokens", input.outputTokens],
      ["cache_read_tokens", input.cachedTokens],
      ["reasoning_tokens", input.reasoningTokens],
    ];
    for (const [dimension, value] of facts) {
      if (value !== undefined) {
        this.ledger.appendUsageFact({ attemptId, kind: "token", dimension, valueDecimal: value, unit: "token", source: input.usageSource });
      }
    }
    if (facts.every(([, value]) => value === undefined)) {
      this.ledger.appendUsageFact({ attemptId, kind: "token", dimension: "total_tokens", valueDecimal: null, unit: "token", source: "unavailable" });
    }
    this.ledger.appendRoutingEvent({
      requestId: input.requestId,
      attemptId,
      eventType: input.status === "succeeded" ? "attempt_completed" : "attempt_failed",
      reasonCode: input.errorCategory ?? null,
    });
    this.attemptIds.delete(mapKey);
  }

  async finishRequest(requestId: string, status: "succeeded" | "failed" | "cancelled", errorCategory?: string): Promise<void> {
    this.ledger.completeRequest(requestId, { status, normalizedError: errorCategory ?? null });
    this.ledger.appendRoutingEvent({ requestId, eventType: "request_completed", reasonCode: errorCategory ?? null });
  }

  async listProviders(): Promise<ProviderView[]> {
    return this.providers.list().map((provider) => this.providerView(provider));
  }

  async createProvider(input: CreateProviderInput): Promise<ProviderView> {
    const provider = this.providers.create({
      slug: input.slug,
      adapterType: input.adapterType,
      baseUrl: input.baseUrl,
      locality: input.locality,
      encryptedSecret: input.apiKey ? encryptSecret(input.apiKey, this.config.masterKey) : null,
    });
    return this.providerView(provider);
  }

  async refreshProviderModels(providerId: string): Promise<{ providerId: string; modelCount: number; fetchedAt: string }> {
    const provider = this.requiredProvider(providerId);
    const adapter = this.adapters[provider.adapterType as ProviderKind];
    if (!adapter) throw new Error(`Unsupported adapter: ${provider.adapterType}`);
    const result = await adapter.discoverModels(this.runtimeProvider(provider));
    this.deployments.applyDiscoverySnapshot(provider.id, result.models.map((model) => ({
      upstreamModelId: model.upstreamId,
      publicModelId: model.id,
      capabilities: model.capabilities,
      rawMetadata: model.metadata,
      capabilitySource: "provider_discovery",
    })), { source: adapter.kind, observedAt: result.fetchedAt });
    return { providerId, modelCount: result.models.length, fetchedAt: result.fetchedAt };
  }

  async listDeploymentsForAdmin(): Promise<unknown[]> {
    return this.providers.list().flatMap((provider) => this.deployments.listByProvider(provider.id).map((deployment) => ({
      ...deployment,
      providerSlug: provider.slug,
      locality: provider.locality,
    })));
  }

  async usageSummary(): Promise<Record<string, unknown>> {
    const row = this.db.prepare(`
      SELECT COUNT(*) AS requests,
        SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END) AS succeeded,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
      FROM ledger_requests
    `).get() as Record<string, string | number | bigint | null>;
    const tokens = this.db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN dimension = 'input_tokens' THEN CAST(value_decimal AS REAL) ELSE 0 END), 0) AS input_tokens,
        COALESCE(SUM(CASE WHEN dimension = 'output_tokens' THEN CAST(value_decimal AS REAL) ELSE 0 END), 0) AS output_tokens
      FROM usage_facts WHERE kind = 'token' AND value_decimal IS NOT NULL
    `).get() as Record<string, string | number | bigint | null>;
    const locality = this.db.prepare(`
      SELECT locality, COUNT(*) AS count FROM ledger_attempts GROUP BY locality
    `).all() as Array<Record<string, string | number | bigint | null>>;
    const localRequests = locality.filter((item) => item.locality === "same_host" || item.locality === "private_lan")
      .reduce((sum, item) => sum + Number(item.count ?? 0), 0);
    const cloudRequests = locality.filter((item) => item.locality === "public_cloud")
      .reduce((sum, item) => sum + Number(item.count ?? 0), 0);
    const inputTokens = Number(tokens.input_tokens ?? 0);
    const outputTokens = Number(tokens.output_tokens ?? 0);
    return {
      requests: Number(row.requests ?? 0),
      successfulRequests: Number(row.succeeded ?? 0),
      failedRequests: Number(row.failed ?? 0),
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      estimatedCost: 0,
      currency: "USD",
      localRequests,
      cloudRequests,
      localShare: this.localShare(locality),
    };
  }

  async monthlyUsage(month?: string): Promise<Record<string, unknown>> {
    const selectedMonth = month ?? this.currentLocalMonth();
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(selectedMonth)) {
      throw new Error("Month must use YYYY-MM format");
    }

    const usageCte = `
      WITH current_usage AS (
        SELECT f.* FROM usage_facts f
        WHERE f.kind = 'token'
          AND NOT EXISTS (
            SELECT 1 FROM usage_facts replacement
            WHERE replacement.replaces_fact_id = f.id
          )
      ), usage_by_attempt AS (
        SELECT attempt_id,
          COALESCE(SUM(CASE WHEN dimension = 'input_tokens' THEN CAST(value_decimal AS REAL) ELSE 0 END), 0) AS input_tokens,
          COALESCE(SUM(CASE WHEN dimension = 'output_tokens' THEN CAST(value_decimal AS REAL) ELSE 0 END), 0) AS output_tokens,
          COALESCE(SUM(CASE WHEN dimension = 'reasoning_tokens' THEN CAST(value_decimal AS REAL) ELSE 0 END), 0) AS reasoning_tokens,
          COALESCE(SUM(CASE WHEN dimension = 'cache_read_tokens' THEN CAST(value_decimal AS REAL) ELSE 0 END), 0) AS cache_read_tokens,
          COALESCE(SUM(CASE WHEN dimension = 'cache_write_tokens' THEN CAST(value_decimal AS REAL) ELSE 0 END), 0) AS cache_write_tokens,
          CASE WHEN SUM(CASE WHEN source IN ('provider_reported', 'runtime_reported') THEN 1 ELSE 0 END) > 0
            THEN 'reported'
            WHEN SUM(CASE WHEN source = 'locally_estimated' THEN 1 ELSE 0 END) > 0
            THEN 'estimated'
            ELSE 'unavailable' END AS coverage
        FROM current_usage GROUP BY attempt_id
      ), monthly_attempts AS (
        SELECT r.id AS request_id, r.received_at, r.virtual_key_id,
          r.client_id, r.project_id, a.id AS attempt_id, a.locality,
          d.public_model_id, p.id AS provider_id, p.slug AS provider_slug,
          COALESCE(u.input_tokens, 0) AS input_tokens,
          COALESCE(u.output_tokens, 0) AS output_tokens,
          COALESCE(u.reasoning_tokens, 0) AS reasoning_tokens,
          COALESCE(u.cache_read_tokens, 0) AS cache_read_tokens,
          COALESCE(u.cache_write_tokens, 0) AS cache_write_tokens,
          COALESCE(u.coverage, 'unavailable') AS coverage
        FROM ledger_requests r
        JOIN ledger_attempts a ON a.request_id = r.id
        LEFT JOIN usage_by_attempt u ON u.attempt_id = a.id
        LEFT JOIN deployments d ON d.id = a.deployment_id
        LEFT JOIN provider_accounts p ON p.id = d.provider_account_id
        WHERE strftime('%Y-%m', r.received_at, 'localtime') = ?
      )
    `;

    type StatRow = Record<string, string | number | bigint | null>;
    const totals = this.db.prepare(`${usageCte}
      SELECT COUNT(DISTINCT request_id) AS requests, COUNT(*) AS attempts,
        COALESCE(SUM(input_tokens), 0) AS input_tokens,
        COALESCE(SUM(output_tokens), 0) AS output_tokens,
        COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens,
        COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
        COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens,
        COUNT(DISTINCT CASE WHEN coverage = 'reported' THEN attempt_id END) AS reported_attempts,
        COUNT(DISTINCT CASE WHEN coverage = 'estimated' THEN attempt_id END) AS estimated_attempts,
        COUNT(DISTINCT CASE WHEN coverage = 'unavailable' THEN attempt_id END) AS unavailable_attempts
      FROM monthly_attempts
    `).get(selectedMonth) as StatRow;

    const grouped = (select: string): StatRow[] => this.db.prepare(`${usageCte} ${select}`).all(selectedMonth) as StatRow[];
    const projection = `COUNT(DISTINCT request_id) AS requests, COUNT(*) AS attempts,
      COALESCE(SUM(input_tokens), 0) AS input_tokens,
      COALESCE(SUM(output_tokens), 0) AS output_tokens,
      COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens,
      COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
      COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens`;

    const providers = grouped(`
      SELECT provider_id AS id, COALESCE(provider_slug, 'unknown') AS name,
        MAX(locality) AS locality, ${projection}
      FROM monthly_attempts GROUP BY provider_id, provider_slug
      ORDER BY input_tokens + output_tokens DESC, name
    `);
    const virtualKeys = grouped(`
      SELECT virtual_key_id AS id, COALESCE(k.label, 'deleted key') AS name,
        ${projection}
      FROM monthly_attempts m LEFT JOIN virtual_keys k ON k.id = m.virtual_key_id
      GROUP BY virtual_key_id, k.label
      ORDER BY input_tokens + output_tokens DESC, name
    `);
    const models = grouped(`
      SELECT COALESCE(public_model_id, 'unknown') AS name, ${projection}
      FROM monthly_attempts GROUP BY public_model_id
      ORDER BY input_tokens + output_tokens DESC, name
    `);
    const clients = grouped(`
      SELECT COALESCE(client_id, 'unattributed') AS name, ${projection}
      FROM monthly_attempts GROUP BY client_id
      ORDER BY input_tokens + output_tokens DESC, name
    `);
    const projects = grouped(`
      SELECT COALESCE(project_id, 'unattributed') AS name, ${projection}
      FROM monthly_attempts GROUP BY project_id
      ORDER BY input_tokens + output_tokens DESC, name
    `);
    const daily = grouped(`
      SELECT strftime('%Y-%m-%d', received_at, 'localtime') AS date, ${projection}
      FROM monthly_attempts GROUP BY date ORDER BY date
    `);

    const normalize = (row: StatRow): Record<string, unknown> => ({
      ...row,
      requests: Number(row.requests ?? 0),
      attempts: Number(row.attempts ?? 0),
      inputTokens: Number(row.input_tokens ?? 0),
      outputTokens: Number(row.output_tokens ?? 0),
      totalTokens: Number(row.input_tokens ?? 0) + Number(row.output_tokens ?? 0),
      reasoningTokens: Number(row.reasoning_tokens ?? 0),
      cacheReadTokens: Number(row.cache_read_tokens ?? 0),
      cacheWriteTokens: Number(row.cache_write_tokens ?? 0),
      input_tokens: undefined,
      output_tokens: undefined,
      reasoning_tokens: undefined,
      cache_read_tokens: undefined,
      cache_write_tokens: undefined,
    });

    return {
      month: selectedMonth,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      totals: {
        ...normalize(totals),
        reportedAttempts: Number(totals.reported_attempts ?? 0),
        estimatedAttempts: Number(totals.estimated_attempts ?? 0),
        unavailableAttempts: Number(totals.unavailable_attempts ?? 0),
      },
      byProvider: providers.map(normalize),
      byVirtualKey: virtualKeys.map(normalize),
      byModel: models.map(normalize),
      byClient: clients.map(normalize),
      byProject: projects.map(normalize),
      daily: daily.map(normalize),
    };
  }

  async recentRequests(limit: number): Promise<unknown[]> {
    return this.db.prepare(`
      SELECT r.id, r.client_id, r.project_id, r.requested_model,
        r.resolved_model, r.status, r.normalized_error, r.received_at,
        r.completed_at, MAX(a.locality) AS locality,
        COALESCE(SUM(CASE WHEN u.dimension IN ('input_tokens', 'output_tokens')
          THEN CAST(u.value_decimal AS REAL) ELSE 0 END), 0) AS total_tokens,
        CASE WHEN r.completed_at IS NULL THEN NULL ELSE
          ROUND((julianday(r.completed_at) - julianday(r.received_at)) * 86400000)
        END AS latency_ms
      FROM ledger_requests r
      LEFT JOIN ledger_attempts a ON a.request_id = r.id
      LEFT JOIN usage_facts u ON u.attempt_id = a.id
      GROUP BY r.id
      ORDER BY r.received_at DESC LIMIT ?
    `).all(limit);
  }

  async createVirtualKey(label: string): Promise<{ id: string; label: string; key: string; createdAt: string }> {
    const rawKey = `cr_live_${randomBytes(24).toString("base64url")}`;
    const key = this.virtualKeys.create({
      prefix: virtualKeyPrefix(rawKey),
      secretHash: hashVirtualKey(rawKey, this.config.keyPepper),
      label,
    });
    return { id: key.id, label: key.label, key: rawKey, createdAt: key.createdAt };
  }

  private localShare(rows: Array<Record<string, string | number | bigint | null>>): number {
    const total = rows.reduce((sum, row) => sum + Number(row.count ?? 0), 0);
    const local = rows.filter((row) => row.locality === "same_host" || row.locality === "private_lan")
      .reduce((sum, row) => sum + Number(row.count ?? 0), 0);
    return total === 0 ? 0 : local / total;
  }

  private currentLocalMonth(): string {
    const parts = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit" }).formatToParts(new Date());
    const year = parts.find((part) => part.type === "year")?.value;
    const month = parts.find((part) => part.type === "month")?.value;
    if (!year || !month) throw new Error("Could not resolve the current local month");
    return `${year}-${month}`;
  }

  private requiredProvider(id: string): StoredProvider {
    const provider = this.providers.getById(id);
    if (!provider) throw new Error(`Provider not found: ${id}`);
    return provider;
  }

  private runtimeProvider(provider: StoredProvider): RuntimeProvider {
    return {
      id: provider.id,
      slug: provider.slug,
      name: provider.slug,
      kind: provider.adapterType as ProviderKind,
      baseUrl: provider.baseUrl,
      apiKey: provider.encryptedSecret ? decryptSecret(provider.encryptedSecret, this.config.masterKey) : null,
      timeoutMs: provider.requestTimeoutMs,
      locality: provider.locality,
    };
  }

  private resolvedDeployment(deployment: Deployment, provider: StoredProvider): ResolvedDeployment {
    const account = this.runtimeProvider(provider);
    return {
      deploymentId: deployment.id,
      providerAccountId: provider.id,
      providerSlug: provider.slug,
      publicModelId: deployment.publicModelId,
      upstreamModelId: deployment.upstreamModelId,
      baseUrl: provider.baseUrl,
      ...(account.apiKey ? { apiKey: account.apiKey } : {}),
      locality: gatewayLocality(provider.locality),
      adapterType: provider.adapterType as ResolvedDeployment["adapterType"],
    };
  }

  private providerView(provider: StoredProvider): ProviderView {
    return {
      id: provider.id,
      slug: provider.slug,
      adapterType: provider.adapterType as ProviderView["adapterType"],
      baseUrl: provider.baseUrl,
      enabled: provider.enabled,
      locality: provider.locality,
      hasApiKey: provider.encryptedSecret !== null,
      createdAt: provider.createdAt,
      updatedAt: provider.updatedAt,
    };
  }
}
