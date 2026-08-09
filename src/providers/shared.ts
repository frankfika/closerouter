import type {
  ConnectionTestResult,
  FetchLike,
  ModelCapabilities,
  ProviderAccount,
  ProviderLocality,
} from "./types.js";

export const DEFAULT_PROVIDER_TIMEOUT_MS = 10_000;

export const UNKNOWN_CAPABILITIES: Readonly<ModelCapabilities> = Object.freeze({
  chat: null,
  embeddings: null,
  streaming: null,
  tools: null,
  vision: null,
  reasoning: null,
});

export class ProviderRequestError extends Error {
  readonly code: string;
  readonly status: number | undefined;

  constructor(message: string, options: { code: string; status?: number; cause?: unknown }) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ProviderRequestError";
    this.code = options.code;
    this.status = options.status;
  }
}

export function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  if (!trimmed) {
    throw new ProviderRequestError("Provider base URL is required", {
      code: "INVALID_BASE_URL",
    });
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (cause) {
    throw new ProviderRequestError("Provider base URL is invalid", {
      code: "INVALID_BASE_URL",
      cause,
    });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ProviderRequestError("Provider base URL must use http or https", {
      code: "INVALID_BASE_URL",
    });
  }
  parsed.hash = "";
  parsed.search = "";
  parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
  return parsed.toString().replace(/\/$/, "");
}

export function appendUrlPath(baseUrl: string, endpoint: string): string {
  const base = normalizeBaseUrl(baseUrl);
  const suffix = endpoint.trim().replace(/^\/+/, "");
  if (!suffix) return base;
  return `${base}/${suffix}`;
}

export function normalizeEndpoint(endpoint: string): string {
  const normalized = endpoint.trim().replace(/^\/+/, "");
  if (!normalized) {
    throw new ProviderRequestError("Provider endpoint is required", {
      code: "INVALID_ENDPOINT",
    });
  }
  return normalized;
}

export function normalizeProviderSlug(slug: string): string {
  const normalized = slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
  if (!normalized) {
    throw new ProviderRequestError("Provider account slug is invalid", {
      code: "INVALID_PROVIDER_SLUG",
    });
  }
  return normalized;
}

export function createPublicModelId(providerSlug: string, upstreamId: string): string {
  const modelId = upstreamId.trim().replace(/^\/+/, "");
  if (!modelId) {
    throw new ProviderRequestError("Upstream model ID is empty", {
      code: "INVALID_MODEL_ID",
    });
  }
  return `${normalizeProviderSlug(providerSlug)}/${modelId}`;
}

export function providerLocality(
  account: ProviderAccount,
  fallback: ProviderLocality,
): ProviderLocality {
  return account.locality ?? fallback;
}

export function authorizationHeaders(account: ProviderAccount): Headers {
  const headers = new Headers({ Accept: "application/json" });
  const apiKey = account.apiKey?.trim();
  if (apiKey) headers.set("Authorization", `Bearer ${apiKey}`);
  return headers;
}

export async function fetchJson(
  fetchImpl: FetchLike,
  url: string,
  account: ProviderAccount,
): Promise<unknown> {
  const timeoutMs = account.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new ProviderRequestError("Provider timeout must be a positive number", {
      code: "INVALID_TIMEOUT",
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: authorizationHeaders(account),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new ProviderRequestError(
        `Provider returned HTTP ${response.status} while fetching models`,
        { code: "PROVIDER_HTTP_ERROR", status: response.status },
      );
    }
    try {
      return await response.json();
    } catch (cause) {
      throw new ProviderRequestError("Provider returned invalid JSON", {
        code: "INVALID_PROVIDER_RESPONSE",
        cause,
      });
    }
  } catch (cause) {
    if (cause instanceof ProviderRequestError) throw cause;
    if (controller.signal.aborted) {
      throw new ProviderRequestError(`Provider request timed out after ${timeoutMs}ms`, {
        code: "PROVIDER_TIMEOUT",
        cause,
      });
    }
    throw new ProviderRequestError("Could not connect to provider", {
      code: "PROVIDER_CONNECTION_ERROR",
      cause,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function runConnectionTest(
  discover: () => Promise<{ models: unknown[] }>,
): Promise<ConnectionTestResult> {
  const startedAt = performance.now();
  try {
    const result = await discover();
    return {
      ok: true,
      latencyMs: elapsedMilliseconds(startedAt),
      modelCount: result.models.length,
    };
  } catch (cause) {
    const error = cause instanceof ProviderRequestError
      ? cause
      : new ProviderRequestError("Provider connection test failed", {
          code: "PROVIDER_CONNECTION_ERROR",
          cause,
        });
    return {
      ok: false,
      latencyMs: elapsedMilliseconds(startedAt),
      error: {
        code: error.code,
        message: error.message,
        ...(error.status === undefined ? {} : { status: error.status }),
      },
    };
  }
}

function elapsedMilliseconds(startedAt: number): number {
  return Math.max(0, Math.round((performance.now() - startedAt) * 100) / 100);
}

export function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function unixTimestampToIso(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return new Date(value * 1000).toISOString();
}
