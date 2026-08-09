export const USAGE_SOURCES = [
  "provider_reported",
  "runtime_reported",
  "locally_estimated",
  "unavailable",
] as const;
export type UsageSource = (typeof USAGE_SOURCES)[number];

export const USAGE_KINDS = ["token", "unit", "performance"] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

export interface LedgerRequest {
  id: string;
  sessionId: string | null;
  virtualKeyId: string | null;
  clientId: string | null;
  projectId: string | null;
  endpoint: string;
  stream: boolean;
  requestedModel: string;
  resolvedModel: string | null;
  mode: string;
  routingPolicy: string | null;
  status: string;
  responseStatus: number | null;
  normalizedError: string | null;
  cancellationSource: string | null;
  tags: Record<string, string>;
  receivedAt: string;
  completedAt: string | null;
}

export interface NewLedgerRequest {
  id?: string;
  sessionId?: string | null;
  virtualKeyId?: string | null;
  clientId?: string | null;
  projectId?: string | null;
  endpoint: string;
  stream?: boolean;
  requestedModel: string;
  resolvedModel?: string | null;
  mode?: string;
  routingPolicy?: string | null;
  tags?: Record<string, string>;
  receivedAt?: string;
}

export interface LedgerAttempt {
  id: string;
  requestId: string;
  branchId: string;
  deploymentId: string | null;
  ordinal: number;
  upstreamModel: string;
  locality: string;
  startReason: string;
  retryReason: string | null;
  fallbackReason: string | null;
  outcome: string;
  upstreamStatus: number | null;
  cancellationObserved: boolean;
  startedAt: string;
  responseStartedAt: string | null;
  completedAt: string | null;
}

export interface NewLedgerAttempt {
  id?: string;
  requestId: string;
  branchId?: string;
  deploymentId?: string | null;
  ordinal: number;
  upstreamModel: string;
  locality: string;
  startReason: string;
  retryReason?: string | null;
  fallbackReason?: string | null;
  startedAt?: string;
}

export interface UsageFact {
  id: string;
  attemptId: string;
  kind: UsageKind;
  dimension: string;
  /** Decimal text prevents precision loss and also represents fractional rates. */
  valueDecimal: string | null;
  unit: string;
  source: UsageSource;
  estimatorId: string | null;
  replacesFactId: string | null;
  observedAt: string;
}

export interface NewUsageFact {
  id?: string;
  attemptId: string;
  kind: UsageKind;
  dimension: string;
  valueDecimal: string | number | bigint | null;
  unit: string;
  source: UsageSource;
  estimatorId?: string | null;
  replacesFactId?: string | null;
  observedAt?: string;
}

export interface CostEntry {
  id: string;
  attemptId: string;
  category: string;
  amountDecimal: string;
  currency: string;
  quantityDecimal: string | null;
  unit: string | null;
  rateDecimal: string | null;
  pricingRuleId: string | null;
  source: string;
  confidence: string | null;
  effectiveAt: string;
  reversesEntryId: string | null;
}

export interface NewCostEntry {
  id?: string;
  attemptId: string;
  category: string;
  amountDecimal: string | number | bigint;
  currency: string;
  quantityDecimal?: string | number | bigint | null;
  unit?: string | null;
  rateDecimal?: string | number | bigint | null;
  pricingRuleId?: string | null;
  source: string;
  confidence?: string | null;
  effectiveAt?: string;
  reversesEntryId?: string | null;
}

export interface RoutingEvent {
  id: string;
  requestId: string;
  attemptId: string | null;
  sequence: number;
  eventType: string;
  reasonCode: string | null;
  metadata: Record<string, unknown>;
  occurredAt: string;
}
