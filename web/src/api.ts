const API_ROOT = '/admin/v1'

export type Locality = 'cloud' | 'local' | 'lan' | string
export type Health = 'healthy' | 'degraded' | 'offline' | 'unknown' | string

export interface UsageSummary {
  requests: number
  successfulRequests: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  estimatedCost: number
  currency: string
  localRequests: number
  cloudRequests: number
}

export interface TokenBreakdown {
  id?: string
  name: string
  locality?: Locality
  requests: number
  attempts: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  reasoningTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

export interface MonthlyUsage {
  month: string
  timezone: string
  totals: TokenBreakdown & {
    reportedAttempts: number
    estimatedAttempts: number
    unavailableAttempts: number
  }
  byProvider: TokenBreakdown[]
  byVirtualKey: TokenBreakdown[]
}

export interface Provider {
  id: string
  name: string
  kind: string
  locality: Locality
  enabled: boolean
  health: Health
  modelCount: number
  lastCheckedAt?: string
}

export interface Deployment {
  id: string
  modelId: string
  providerId: string
  providerName?: string
  locality: Locality
  health: Health
  available: boolean
  latencyMs?: number
}

export interface LedgerRequest {
  id: string
  requestedModel: string
  resolvedModel?: string
  providerName?: string
  locality: Locality
  status: string
  totalTokens: number
  cost?: number
  latencyMs?: number
  createdAt: string
}

export interface DashboardData {
  summary: UsageSummary
  monthly: MonthlyUsage
  providers: Provider[]
  deployments: Deployment[]
  requests: LedgerRequest[]
}

const emptyTokenBreakdown: TokenBreakdown = {
  name: '', requests: 0, attempts: 0, inputTokens: 0, outputTokens: 0,
  totalTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
}

const emptyMonthly: MonthlyUsage = {
  month: '', timezone: '',
  totals: { ...emptyTokenBreakdown, reportedAttempts: 0, estimatedAttempts: 0, unavailableAttempts: 0 },
  byProvider: [], byVirtualKey: [],
}

const emptySummary: UsageSummary = {
  requests: 0,
  successfulRequests: 0,
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  estimatedCost: 0,
  currency: 'USD',
  localRequests: 0,
  cloudRequests: 0,
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
    this.name = 'ApiError'
  }
}

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const adminToken = sessionStorage.getItem('closerouter.adminToken')
  const response = await fetch(`${API_ROOT}${path}`, {
    headers: {
      Accept: 'application/json',
      ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}),
    },
    credentials: 'same-origin',
    signal,
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { message?: string }; message?: string } | null
    throw new ApiError(response.status, body?.error?.message ?? body?.message ?? `Request failed (${response.status})`)
  }
  return response.json() as Promise<T>
}

export function setAdminToken(token: string) {
  const normalized = token.trim()
  if (normalized) sessionStorage.setItem('closerouter.adminToken', normalized)
  else sessionStorage.removeItem('closerouter.adminToken')
}

type UnknownRecord = Record<string, unknown>
const record = (value: unknown): UnknownRecord => value && typeof value === 'object' ? value as UnknownRecord : {}
const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : 0
const str = (value: unknown, fallback = '') => typeof value === 'string' ? value : fallback
const bool = (value: unknown, fallback = false) => typeof value === 'boolean' ? value : fallback
const list = (payload: unknown, key: string): unknown[] => {
  if (Array.isArray(payload)) return payload
  const value = record(payload)[key] ?? record(payload).data
  return Array.isArray(value) ? value : []
}

function normalizeSummary(payload: unknown): UsageSummary {
  const raw = record(record(payload).summary ?? record(payload).data ?? payload)
  const input = num(raw.input_tokens ?? raw.inputTokens)
  const output = num(raw.output_tokens ?? raw.outputTokens)
  return {
    ...emptySummary,
    requests: num(raw.requests ?? raw.request_count),
    successfulRequests: num(raw.successful_requests ?? raw.successfulRequests),
    inputTokens: input,
    outputTokens: output,
    totalTokens: num(raw.total_tokens ?? raw.totalTokens) || input + output,
    estimatedCost: num(raw.estimated_cost ?? raw.estimatedCost ?? raw.cost),
    currency: str(raw.currency, 'USD'),
    localRequests: num(raw.local_requests ?? raw.localRequests),
    cloudRequests: num(raw.cloud_requests ?? raw.cloudRequests),
  }
}

function normalizeTokenBreakdown(value: unknown): TokenBreakdown {
  const raw = record(value)
  const inputTokens = num(raw.inputTokens ?? raw.input_tokens)
  const outputTokens = num(raw.outputTokens ?? raw.output_tokens)
  return {
    ...emptyTokenBreakdown,
    id: str(raw.id) || undefined,
    name: str(raw.name, 'Unknown'),
    locality: str(raw.locality) || undefined,
    requests: num(raw.requests),
    attempts: num(raw.attempts),
    inputTokens,
    outputTokens,
    totalTokens: num(raw.totalTokens ?? raw.total_tokens) || inputTokens + outputTokens,
    reasoningTokens: num(raw.reasoningTokens ?? raw.reasoning_tokens),
    cacheReadTokens: num(raw.cacheReadTokens ?? raw.cache_read_tokens),
    cacheWriteTokens: num(raw.cacheWriteTokens ?? raw.cache_write_tokens),
  }
}

function normalizeMonthly(payload: unknown): MonthlyUsage {
  const raw = record(record(payload).data ?? payload)
  const totalsRaw = record(raw.totals)
  return {
    ...emptyMonthly,
    month: str(raw.month),
    timezone: str(raw.timezone),
    totals: {
      ...normalizeTokenBreakdown(totalsRaw),
      reportedAttempts: num(totalsRaw.reportedAttempts ?? totalsRaw.reported_attempts),
      estimatedAttempts: num(totalsRaw.estimatedAttempts ?? totalsRaw.estimated_attempts),
      unavailableAttempts: num(totalsRaw.unavailableAttempts ?? totalsRaw.unavailable_attempts),
    },
    byProvider: list(raw.byProvider ?? raw.by_provider, 'byProvider').map(normalizeTokenBreakdown),
    byVirtualKey: list(raw.byVirtualKey ?? raw.by_virtual_key, 'byVirtualKey').map(normalizeTokenBreakdown),
  }
}

function normalizeProvider(value: unknown): Provider {
  const raw = record(value)
  return {
    id: str(raw.id),
    name: str(raw.name ?? raw.slug, str(raw.id, 'Unnamed provider')),
    kind: str(raw.kind ?? raw.type ?? raw.adapterType ?? raw.adapter_type, 'custom'),
    locality: str(raw.locality, 'cloud'),
    enabled: bool(raw.enabled, true),
    health: str(raw.health ?? raw.status, 'unknown'),
    modelCount: num(raw.model_count ?? raw.modelCount),
    lastCheckedAt: str(raw.last_checked_at ?? raw.lastCheckedAt ?? raw.updatedAt ?? raw.updated_at) || undefined,
  }
}

function normalizeDeployment(value: unknown): Deployment {
  const raw = record(value)
  return {
    id: str(raw.id),
    modelId: str(raw.model_id ?? raw.modelId ?? raw.publicModelId ?? raw.public_model_id ?? raw.upstream_model_id, 'Unknown model'),
    providerId: str(raw.provider_id ?? raw.providerId ?? raw.providerAccountId ?? raw.provider_account_id),
    providerName: str(raw.provider_name ?? raw.providerName) || undefined,
    locality: str(raw.locality, 'cloud'),
    health: str(raw.health ?? raw.status ?? raw.availability, 'unknown'),
    available: bool(raw.available, str(raw.availability, 'available') === 'available') && bool(raw.enabled, true),
    latencyMs: num(raw.latency_ms ?? raw.latencyMs) || undefined,
  }
}

function normalizeRequest(value: unknown): LedgerRequest {
  const raw = record(value)
  return {
    id: str(raw.id),
    requestedModel: str(raw.requested_model ?? raw.requestedModel ?? raw.model, 'Unknown model'),
    resolvedModel: str(raw.resolved_model ?? raw.resolvedModel) || undefined,
    providerName: str(raw.provider_name ?? raw.providerName ?? raw.provider) || undefined,
    locality: str(raw.locality, 'cloud'),
    status: str(raw.status, 'unknown'),
    totalTokens: num(raw.total_tokens ?? raw.totalTokens ?? raw.tokens),
    cost: num(raw.cost ?? raw.estimated_cost) || undefined,
    latencyMs: num(raw.latency_ms ?? raw.latencyMs) || undefined,
    createdAt: str(raw.created_at ?? raw.createdAt ?? raw.receivedAt ?? raw.received_at),
  }
}

export async function fetchDashboard(signal?: AbortSignal): Promise<DashboardData> {
  const [summary, monthly, providers, deployments, requests] = await Promise.all([
    get<unknown>('/usage/summary', signal),
    get<unknown>('/usage/monthly', signal),
    get<unknown>('/providers', signal),
    get<unknown>('/deployments', signal),
    get<unknown>('/requests?limit=12', signal),
  ])

  return {
    summary: normalizeSummary(summary),
    monthly: normalizeMonthly(monthly),
    providers: list(providers, 'providers').map(normalizeProvider),
    deployments: list(deployments, 'deployments').map(normalizeDeployment),
    requests: list(requests, 'requests').map(normalizeRequest),
  }
}
