import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  CostEntry,
  LedgerAttempt,
  LedgerRequest,
  NewCostEntry,
  NewLedgerAttempt,
  NewLedgerRequest,
  NewUsageFact,
  RoutingEvent,
  UsageFact,
} from "../domain/ledger.js";
import { inTransaction } from "./database.js";
import { bool, jsonObject, nullableString, type SqlRow } from "./rows.js";

export interface CompleteRequestInput {
  status: string;
  completedAt?: string;
  resolvedModel?: string | null;
  responseStatus?: number | null;
  normalizedError?: string | null;
  cancellationSource?: string | null;
}

export interface CompleteAttemptInput {
  outcome: string;
  completedAt?: string;
  responseStartedAt?: string | null;
  upstreamStatus?: number | null;
  cancellationObserved?: boolean;
}

export interface AppendRoutingEventInput {
  id?: string;
  requestId: string;
  attemptId?: string | null;
  eventType: string;
  reasonCode?: string | null;
  metadata?: Record<string, unknown>;
  occurredAt?: string;
}

export class LedgerRepository {
  constructor(private readonly db: DatabaseSync) {}

  createRequest(input: NewLedgerRequest): LedgerRequest {
    const id = input.id ?? randomUUID();
    this.db.prepare(`
      INSERT INTO ledger_requests (
        id, session_id, virtual_key_id, client_id, project_id, endpoint, stream,
        requested_model, resolved_model, mode, routing_policy, status,
        response_status, normalized_error, cancellation_source, tags_json,
        received_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in_progress', NULL, NULL, NULL, ?, ?, NULL)
    `).run(
      id,
      input.sessionId ?? null,
      input.virtualKeyId ?? null,
      input.clientId ?? null,
      input.projectId ?? null,
      input.endpoint,
      input.stream ? 1 : 0,
      input.requestedModel,
      input.resolvedModel ?? null,
      input.mode ?? "single",
      input.routingPolicy ?? null,
      JSON.stringify(input.tags ?? {}),
      input.receivedAt ?? new Date().toISOString(),
    );
    return this.getRequest(id)!;
  }

  completeRequest(id: string, input: CompleteRequestInput): LedgerRequest {
    const result = this.db.prepare(`
      UPDATE ledger_requests SET
        status = ?, completed_at = ?,
        resolved_model = COALESCE(?, resolved_model), response_status = ?,
        normalized_error = ?, cancellation_source = ?
      WHERE id = ? AND completed_at IS NULL
    `).run(
      input.status,
      input.completedAt ?? new Date().toISOString(),
      input.resolvedModel ?? null,
      input.responseStatus ?? null,
      input.normalizedError ?? null,
      input.cancellationSource ?? null,
      id,
    );
    if (result.changes !== 1) throw new Error(`Request missing or already completed: ${id}`);
    return this.getRequest(id)!;
  }

  getRequest(id: string): LedgerRequest | null {
    const row = this.db.prepare("SELECT * FROM ledger_requests WHERE id = ?").get(id);
    return row ? mapRequest(row as SqlRow) : null;
  }

  createAttempt(input: NewLedgerAttempt): LedgerAttempt {
    const id = input.id ?? randomUUID();
    const branchId = input.branchId ?? "default";
    this.db.prepare(`
      INSERT INTO ledger_attempts (
        id, request_id, branch_id, deployment_id, ordinal, upstream_model,
        locality, start_reason, retry_reason, fallback_reason, outcome,
        upstream_status, cancellation_observed, started_at,
        response_started_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in_progress', NULL, 0, ?, NULL, NULL)
    `).run(
      id,
      input.requestId,
      branchId,
      input.deploymentId ?? null,
      input.ordinal,
      input.upstreamModel,
      input.locality,
      input.startReason,
      input.retryReason ?? null,
      input.fallbackReason ?? null,
      input.startedAt ?? new Date().toISOString(),
    );
    return this.getAttempt(id)!;
  }

  completeAttempt(id: string, input: CompleteAttemptInput): LedgerAttempt {
    const result = this.db.prepare(`
      UPDATE ledger_attempts SET outcome = ?, upstream_status = ?,
        cancellation_observed = ?, response_started_at = ?, completed_at = ?
      WHERE id = ? AND completed_at IS NULL
    `).run(
      input.outcome,
      input.upstreamStatus ?? null,
      input.cancellationObserved ? 1 : 0,
      input.responseStartedAt ?? null,
      input.completedAt ?? new Date().toISOString(),
      id,
    );
    if (result.changes !== 1) throw new Error(`Attempt missing or already completed: ${id}`);
    return this.getAttempt(id)!;
  }

  getAttempt(id: string): LedgerAttempt | null {
    const row = this.db.prepare("SELECT * FROM ledger_attempts WHERE id = ?").get(id);
    return row ? mapAttempt(row as SqlRow) : null;
  }

  listAttempts(requestId: string): LedgerAttempt[] {
    return this.db.prepare(`
      SELECT * FROM ledger_attempts WHERE request_id = ? ORDER BY branch_id, ordinal
    `).all(requestId).map((row) => mapAttempt(row as SqlRow));
  }

  appendUsageFact(input: NewUsageFact): UsageFact {
    const id = input.id ?? randomUUID();
    const value = decimalOrNull(input.valueDecimal);
    if (input.replacesFactId) {
      const replaced = this.getUsageFact(input.replacesFactId);
      if (!replaced) throw new Error(`Usage fact to replace does not exist: ${input.replacesFactId}`);
      if (
        replaced.attemptId !== input.attemptId ||
        replaced.kind !== input.kind ||
        replaced.dimension !== input.dimension ||
        replaced.unit !== input.unit
      ) {
        throw new Error("A usage correction must retain attempt, kind, dimension, and unit");
      }
    }
    this.db.prepare(`
      INSERT INTO usage_facts (
        id, attempt_id, kind, dimension, value_decimal, unit, source,
        estimator_id, replaces_fact_id, observed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      input.attemptId,
      input.kind,
      input.dimension,
      value,
      input.unit ?? null,
      input.source,
      input.estimatorId ?? null,
      input.replacesFactId ?? null,
      input.observedAt ?? new Date().toISOString(),
    );
    return this.getUsageFact(id)!;
  }

  getUsageFact(id: string): UsageFact | null {
    const row = this.db.prepare("SELECT * FROM usage_facts WHERE id = ?").get(id);
    return row ? mapUsageFact(row as SqlRow) : null;
  }

  listUsageFacts(attemptId: string, currentOnly = false): UsageFact[] {
    const sql = currentOnly
      ? `SELECT f.* FROM usage_facts f
         WHERE f.attempt_id = ? AND NOT EXISTS (
           SELECT 1 FROM usage_facts replacement WHERE replacement.replaces_fact_id = f.id
         ) ORDER BY f.observed_at, f.id`
      : "SELECT * FROM usage_facts WHERE attempt_id = ? ORDER BY observed_at, id";
    return this.db.prepare(sql).all(attemptId).map((row) => mapUsageFact(row as SqlRow));
  }

  appendCostEntry(input: NewCostEntry): CostEntry {
    const id = input.id ?? randomUUID();
    if (input.reversesEntryId) {
      const reversed = this.db.prepare("SELECT * FROM cost_entries WHERE id = ?")
        .get(input.reversesEntryId) as SqlRow | undefined;
      if (!reversed) throw new Error(`Cost entry to reverse does not exist: ${input.reversesEntryId}`);
      if (
        reversed.attempt_id !== input.attemptId ||
        reversed.category !== input.category ||
        reversed.currency !== input.currency
      ) {
        throw new Error("A cost reversal must retain attempt, category, and currency");
      }
    }
    this.db.prepare(`
      INSERT INTO cost_entries (
        id, attempt_id, category, amount_decimal, currency, quantity_decimal,
        unit, rate_decimal, pricing_rule_id, source, confidence, effective_at,
        reverses_entry_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      input.attemptId,
      input.category,
      decimal(input.amountDecimal),
      input.currency,
      decimalOrNull(input.quantityDecimal),
      input.unit ?? null,
      decimalOrNull(input.rateDecimal),
      input.pricingRuleId ?? null,
      input.source,
      input.confidence ?? null,
      input.effectiveAt ?? new Date().toISOString(),
      input.reversesEntryId ?? null,
    );
    const row = this.db.prepare("SELECT * FROM cost_entries WHERE id = ?").get(id);
    if (!row) throw new Error("Cost entry insert failed");
    return mapCostEntry(row as SqlRow);
  }

  listCostEntries(attemptId: string): CostEntry[] {
    return this.db.prepare("SELECT * FROM cost_entries WHERE attempt_id = ? ORDER BY effective_at, id")
      .all(attemptId).map((row) => mapCostEntry(row as SqlRow));
  }

  appendRoutingEvent(input: AppendRoutingEventInput): RoutingEvent {
    return inTransaction(this.db, () => {
      if (input.attemptId) {
        const owner = this.db.prepare("SELECT request_id FROM ledger_attempts WHERE id = ?")
          .get(input.attemptId) as SqlRow | undefined;
        if (!owner || owner.request_id !== input.requestId) {
          throw new Error("Routing event attempt must belong to its request");
        }
      }
      const next = this.db.prepare(`
        SELECT COALESCE(MAX(sequence) + 1, 0) AS sequence
        FROM routing_events WHERE request_id = ?
      `).get(input.requestId) as SqlRow;
      const event: RoutingEvent = {
        id: input.id ?? randomUUID(),
        requestId: input.requestId,
        attemptId: input.attemptId ?? null,
        sequence: Number(next.sequence),
        eventType: input.eventType,
        reasonCode: input.reasonCode ?? null,
        metadata: input.metadata ?? {},
        occurredAt: input.occurredAt ?? new Date().toISOString(),
      };
      this.db.prepare(`
        INSERT INTO routing_events (
          id, request_id, attempt_id, sequence, event_type, reason_code,
          metadata_json, occurred_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        event.id, event.requestId, event.attemptId, event.sequence,
        event.eventType, event.reasonCode, JSON.stringify(event.metadata), event.occurredAt,
      );
      return event;
    });
  }

  listRoutingEvents(requestId: string): RoutingEvent[] {
    return this.db.prepare("SELECT * FROM routing_events WHERE request_id = ? ORDER BY sequence")
      .all(requestId).map((row) => mapRoutingEvent(row as SqlRow));
  }
}

const DECIMAL = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

function decimal(value: string | number | bigint): string {
  const result = String(value);
  if (!DECIMAL.test(result) || (typeof value === "number" && !Number.isFinite(value))) {
    throw new TypeError(`Invalid decimal value: ${result}`);
  }
  return result;
}

function decimalOrNull(value: string | number | bigint | null | undefined): string | null {
  return value == null ? null : decimal(value);
}

function mapRequest(row: SqlRow): LedgerRequest {
  return {
    id: String(row.id), sessionId: nullableString(row.session_id),
    virtualKeyId: nullableString(row.virtual_key_id), clientId: nullableString(row.client_id),
    projectId: nullableString(row.project_id), endpoint: String(row.endpoint), stream: bool(row.stream),
    requestedModel: String(row.requested_model), resolvedModel: nullableString(row.resolved_model),
    mode: String(row.mode), routingPolicy: nullableString(row.routing_policy), status: String(row.status),
    responseStatus: row.response_status == null ? null : Number(row.response_status),
    normalizedError: nullableString(row.normalized_error),
    cancellationSource: nullableString(row.cancellation_source),
    tags: jsonObject(row.tags_json, {}), receivedAt: String(row.received_at),
    completedAt: nullableString(row.completed_at),
  };
}

function mapAttempt(row: SqlRow): LedgerAttempt {
  return {
    id: String(row.id), requestId: String(row.request_id), branchId: String(row.branch_id),
    deploymentId: nullableString(row.deployment_id), ordinal: Number(row.ordinal),
    upstreamModel: String(row.upstream_model), locality: String(row.locality),
    startReason: String(row.start_reason), retryReason: nullableString(row.retry_reason),
    fallbackReason: nullableString(row.fallback_reason), outcome: String(row.outcome),
    upstreamStatus: row.upstream_status == null ? null : Number(row.upstream_status),
    cancellationObserved: bool(row.cancellation_observed), startedAt: String(row.started_at),
    responseStartedAt: nullableString(row.response_started_at), completedAt: nullableString(row.completed_at),
  };
}

function mapUsageFact(row: SqlRow): UsageFact {
  return {
    id: String(row.id), attemptId: String(row.attempt_id), kind: String(row.kind) as UsageFact["kind"],
    dimension: String(row.dimension), valueDecimal: nullableString(row.value_decimal), unit: String(row.unit),
    source: String(row.source) as UsageFact["source"], estimatorId: nullableString(row.estimator_id),
    replacesFactId: nullableString(row.replaces_fact_id), observedAt: String(row.observed_at),
  };
}

function mapCostEntry(row: SqlRow): CostEntry {
  return {
    id: String(row.id), attemptId: String(row.attempt_id), category: String(row.category),
    amountDecimal: String(row.amount_decimal), currency: String(row.currency),
    quantityDecimal: nullableString(row.quantity_decimal), unit: nullableString(row.unit),
    rateDecimal: nullableString(row.rate_decimal), pricingRuleId: nullableString(row.pricing_rule_id),
    source: String(row.source), confidence: nullableString(row.confidence),
    effectiveAt: String(row.effective_at), reversesEntryId: nullableString(row.reverses_entry_id),
  };
}

function mapRoutingEvent(row: SqlRow): RoutingEvent {
  return {
    id: String(row.id), requestId: String(row.request_id), attemptId: nullableString(row.attempt_id),
    sequence: Number(row.sequence), eventType: String(row.event_type), reasonCode: nullableString(row.reason_code),
    metadata: jsonObject(row.metadata_json, {}), occurredAt: String(row.occurred_at),
  };
}
