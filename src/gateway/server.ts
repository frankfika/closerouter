import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import type { AppConfig } from "../config.js";
import type { AttemptFinish, ControlPlaneRuntime, CreateProviderInput, ResolvedDeployment } from "./contracts.js";
import { bearerToken, HttpError, readJsonBody, requestId, safeTokenEqual, sendJson, sendOpenAIError } from "./http-utils.js";

const SUPPORTED_PROXY_ENDPOINTS = new Set([
  "/v1/chat/completions",
  "/v1/responses",
  "/v1/embeddings",
]);

const STATIC_CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

async function serveDashboard(pathname: string, res: ServerResponse): Promise<boolean> {
  if (pathname !== "/" && !pathname.startsWith("/assets/")) return false;
  const relative = pathname === "/" ? "index.html" : normalize(pathname).replace(/^\/+/, "");
  if (relative.startsWith("..")) return false;
  const file = join(process.cwd(), "web", "dist", relative);
  try {
    if (!(await stat(file)).isFile()) return false;
    const body = await readFile(file);
    res.writeHead(200, {
      "content-type": STATIC_CONTENT_TYPES[extname(file)] ?? "application/octet-stream",
      "content-length": body.length,
      "cache-control": relative === "index.html" ? "no-cache" : "public, max-age=31536000, immutable",
    });
    res.end(body);
    return true;
  } catch {
    return false;
  }
}

function optionalHeader(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return typeof value === "string" && value.length > 0 ? value.slice(0, 256) : undefined;
}

function upstreamUrl(deployment: ResolvedDeployment, pathname: string): URL {
  const base = new URL(deployment.baseUrl.endsWith("/") ? deployment.baseUrl : `${deployment.baseUrl}/`);
  const endpoint = pathname.replace(/^\/v1\//, "");
  if (deployment.adapterType === "ollama") {
    return new URL(`v1/${endpoint}`, base);
  }
  const normalizedPath = base.pathname.replace(/\/$/, "");
  if (normalizedPath.endsWith("/v1")) return new URL(endpoint, `${base.toString().replace(/\/$/, "")}/`);
  return new URL(`v1/${endpoint}`, base);
}

function extractUsage(body: unknown): Pick<AttemptFinish, "inputTokens" | "outputTokens" | "cachedTokens" | "reasoningTokens" | "usageSource"> {
  if (!body || typeof body !== "object") return { usageSource: "unavailable" };
  const usage = (body as Record<string, unknown>).usage;
  if (!usage || typeof usage !== "object") return { usageSource: "unavailable" };
  const value = usage as Record<string, unknown>;
  const number = (key: string): number | undefined => typeof value[key] === "number" ? value[key] : undefined;
  const promptDetails = value.prompt_tokens_details && typeof value.prompt_tokens_details === "object"
    ? value.prompt_tokens_details as Record<string, unknown>
    : {};
  const completionDetails = value.completion_tokens_details && typeof value.completion_tokens_details === "object"
    ? value.completion_tokens_details as Record<string, unknown>
    : {};
  const inputTokens = number("prompt_tokens") ?? number("input_tokens");
  const outputTokens = number("completion_tokens") ?? number("output_tokens");
  const cachedTokens = typeof promptDetails.cached_tokens === "number" ? promptDetails.cached_tokens : undefined;
  const reasoningTokens = typeof completionDetails.reasoning_tokens === "number" ? completionDetails.reasoning_tokens : undefined;
  return {
    usageSource: "provider_reported",
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(cachedTokens !== undefined ? { cachedTokens } : {}),
    ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
  };
}

export function createGatewayServer(config: AppConfig, runtime: ControlPlaneRuntime): Server {
  return createServer(async (req, res) => {
    const id = requestId(req);
    res.setHeader("x-closerouter-request-id", id);
    try {
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      if (req.method === "GET" && url.pathname === "/healthz") {
        sendJson(res, 200, { status: "ok" }, id);
        return;
      }
      if (req.method === "GET" && await serveDashboard(url.pathname, res)) return;

      if (url.pathname.startsWith("/admin/v1/")) {
        const token = bearerToken(req);
        if (!token || !safeTokenEqual(token, config.adminToken)) {
          throw new HttpError(401, "invalid_admin_token", "Invalid administrator token");
        }
        if (req.method === "GET" && url.pathname === "/admin/v1/providers") {
          sendJson(res, 200, { data: await runtime.listProviders() }, id);
          return;
        }
        if (req.method === "POST" && url.pathname === "/admin/v1/providers") {
          const { body } = await readJsonBody(req, config.requestBodyLimitBytes);
          const slug = body.slug;
          const adapterType = body.adapterType;
          const baseUrl = body.baseUrl;
          const locality = body.locality;
          if (typeof slug !== "string" || !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(slug)) {
            throw new HttpError(400, "invalid_provider_slug", "Provider slug is invalid");
          }
          if (adapterType !== "openai-compatible" && adapterType !== "ollama") {
            throw new HttpError(400, "invalid_adapter_type", "Unsupported provider adapter");
          }
          if (typeof baseUrl !== "string") throw new HttpError(400, "invalid_base_url", "Provider base URL is required");
          try { new URL(baseUrl); } catch { throw new HttpError(400, "invalid_base_url", "Provider base URL is invalid"); }
          if (locality !== "local" && locality !== "lan" && locality !== "cloud") {
            throw new HttpError(400, "invalid_locality", "Provider locality must be local, lan, or cloud");
          }
          const input: CreateProviderInput = {
            slug,
            adapterType,
            baseUrl,
            locality,
            ...(typeof body.apiKey === "string" && body.apiKey.length > 0 ? { apiKey: body.apiKey } : {}),
          };
          sendJson(res, 201, { data: await runtime.createProvider(input) }, id);
          return;
        }
        const refreshMatch = /^\/admin\/v1\/providers\/([^/]+)\/refresh-models$/.exec(url.pathname);
        if (req.method === "POST" && refreshMatch?.[1]) {
          sendJson(res, 200, { data: await runtime.refreshProviderModels(decodeURIComponent(refreshMatch[1])) }, id);
          return;
        }
        if (req.method === "GET" && url.pathname === "/admin/v1/deployments") {
          sendJson(res, 200, { data: await runtime.listDeploymentsForAdmin() }, id);
          return;
        }
        if (req.method === "GET" && url.pathname === "/admin/v1/usage/summary") {
          sendJson(res, 200, { data: await runtime.usageSummary() }, id);
          return;
        }
        if (req.method === "GET" && url.pathname === "/admin/v1/usage/monthly") {
          const month = url.searchParams.get("month") ?? undefined;
          if (month !== undefined && !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) {
            throw new HttpError(400, "invalid_month", "Month must use YYYY-MM format");
          }
          sendJson(res, 200, { data: await runtime.monthlyUsage(month) }, id);
          return;
        }
        if (req.method === "GET" && url.pathname === "/admin/v1/requests") {
          const requestedLimit = Number(url.searchParams.get("limit") ?? "50");
          const limit = Number.isSafeInteger(requestedLimit) ? Math.min(200, Math.max(1, requestedLimit)) : 50;
          sendJson(res, 200, { data: await runtime.recentRequests(limit) }, id);
          return;
        }
        if (req.method === "POST" && url.pathname === "/admin/v1/virtual-keys") {
          const { body } = await readJsonBody(req, config.requestBodyLimitBytes);
          const label = typeof body.label === "string" && body.label.trim() ? body.label.trim().slice(0, 128) : "personal";
          sendJson(res, 201, { data: await runtime.createVirtualKey(label) }, id);
          return;
        }
        throw new HttpError(404, "not_found", "Administrator route not found");
      }

      const rawKey = bearerToken(req);
      if (!rawKey) throw new HttpError(401, "missing_api_key", "Missing bearer token");
      const key = await runtime.authenticateVirtualKey(rawKey);
      if (!key) throw new HttpError(401, "invalid_api_key", "Invalid or revoked CloseRouter key");

      if (req.method === "GET" && url.pathname === "/v1/models") {
        const models = await runtime.listVisibleModels(key);
        sendJson(res, 200, {
          object: "list",
          data: models.map((model) => ({
            id: model.id,
            object: "model",
            created: model.created,
            owned_by: model.ownedBy,
            closerouter: {
              kind: model.kind,
              capabilities: model.capabilities,
              available: model.available,
              locality: model.locality,
            },
          })),
        }, id);
        return;
      }

      if (req.method !== "POST" || !SUPPORTED_PROXY_ENDPOINTS.has(url.pathname)) {
        throw new HttpError(404, "not_found", "Endpoint not found");
      }

      const { body } = await readJsonBody(req, config.requestBodyLimitBytes);
      const model = body.model;
      if (typeof model !== "string" || model.length === 0) {
        throw new HttpError(400, "missing_model", "The model field is required");
      }
      const deployment = await runtime.resolveDeployment(model, key);
      if (!deployment) throw new HttpError(404, "model_not_found", `Model '${model}' is unavailable`);
      const stream = body.stream === true;
      const startedAt = new Date().toISOString();
      await runtime.beginRequest({
        requestId: id,
        virtualKeyId: key.id,
        client: optionalHeader(req, "x-closerouter-client"),
        project: optionalHeader(req, "x-closerouter-project"),
        session: optionalHeader(req, "x-closerouter-session"),
        endpoint: url.pathname,
        requestedModel: model,
        stream,
        startedAt,
      });
      await runtime.beginAttempt({ requestId: id, deployment, startedAt: new Date().toISOString() });

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(new Error("upstream timeout")), config.upstreamTimeoutMs);
      req.once("aborted", () => controller.abort(new Error("client disconnected")));
      let upstream: Response;
      try {
        upstream = await fetch(upstreamUrl(deployment, url.pathname), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: stream ? "text/event-stream" : "application/json",
            ...(deployment.apiKey ? { authorization: `Bearer ${deployment.apiKey}` } : {}),
          },
          body: JSON.stringify({ ...body, model: deployment.upstreamModelId }),
          signal: controller.signal,
        });
      } catch (error) {
        clearTimeout(timeout);
        const cancelled = controller.signal.aborted;
        await runtime.finishAttempt({
          requestId: id,
          deploymentId: deployment.deploymentId,
          status: cancelled ? "cancelled" : "failed",
          completedAt: new Date().toISOString(),
          usageSource: "unavailable",
          errorCategory: cancelled ? "cancelled" : "connection",
        });
        await runtime.finishRequest(id, cancelled ? "cancelled" : "failed", cancelled ? "cancelled" : "connection");
        throw new HttpError(cancelled ? 504 : 502, cancelled ? "upstream_timeout" : "upstream_connection", error instanceof Error ? error.message : "Upstream connection failed");
      }

      const firstByteAt = new Date().toISOString();
      res.statusCode = upstream.status;
      res.setHeader("content-type", upstream.headers.get("content-type") ?? (stream ? "text/event-stream" : "application/json"));
      res.setHeader("cache-control", "no-cache");
      res.setHeader("x-closerouter-resolved-model", deployment.publicModelId);

      if (stream && upstream.body) {
        Readable.fromWeb(upstream.body as never).pipe(res);
        res.once("finish", async () => {
          clearTimeout(timeout);
          await runtime.finishAttempt({
            requestId: id,
            deploymentId: deployment.deploymentId,
            status: upstream.ok ? "succeeded" : "failed",
            upstreamStatus: upstream.status,
            firstByteAt,
            completedAt: new Date().toISOString(),
            usageSource: "unavailable",
            ...(!upstream.ok ? { errorCategory: "upstream_error" } : {}),
          });
          await runtime.finishRequest(id, upstream.ok ? "succeeded" : "failed", upstream.ok ? undefined : "upstream_error");
        });
        return;
      }

      const text = await upstream.text();
      clearTimeout(timeout);
      let responseBody: unknown;
      try { responseBody = JSON.parse(text); } catch { responseBody = null; }
      const usage = extractUsage(responseBody);
      await runtime.finishAttempt({
        requestId: id,
        deploymentId: deployment.deploymentId,
        status: upstream.ok ? "succeeded" : "failed",
        upstreamStatus: upstream.status,
        firstByteAt,
        completedAt: new Date().toISOString(),
        ...usage,
        ...(!upstream.ok ? { errorCategory: "upstream_error" } : {}),
      });
      await runtime.finishRequest(id, upstream.ok ? "succeeded" : "failed", upstream.ok ? undefined : "upstream_error");
      res.end(text);
    } catch (error) {
      if (res.headersSent) {
        res.destroy(error instanceof Error ? error : undefined);
        return;
      }
      const httpError = error instanceof HttpError
        ? error
        : new HttpError(500, "internal_error", error instanceof Error ? error.message : "Internal server error");
      sendOpenAIError(res, httpError, id);
    }
  });
}
