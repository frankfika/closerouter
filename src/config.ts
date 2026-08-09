import { resolve } from "node:path";

export interface AppConfig {
  host: string;
  port: number;
  databasePath: string;
  adminToken: string;
  masterKey: string;
  keyPepper: string;
  bootstrapKey: string | undefined;
  contentLogging: boolean;
  requestBodyLimitBytes: number;
  upstreamTimeoutMs: number;
}

function parsePositiveInteger(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const host = env.CLOSEROUTER_HOST ?? "127.0.0.1";
  const allowRemote = env.CLOSEROUTER_ALLOW_REMOTE === "true";
  if (host !== "127.0.0.1" && host !== "::1" && host !== "localhost" && !allowRemote) {
    throw new Error("Refusing a non-loopback host without CLOSEROUTER_ALLOW_REMOTE=true");
  }

  const adminToken = env.CLOSEROUTER_ADMIN_TOKEN;
  if (!adminToken || adminToken.length < 16) {
    throw new Error("CLOSEROUTER_ADMIN_TOKEN must contain at least 16 characters");
  }
  const masterKey = env.CLOSEROUTER_MASTER_KEY;
  if (!masterKey || masterKey.length < 32) {
    throw new Error("CLOSEROUTER_MASTER_KEY must contain at least 32 characters");
  }
  const keyPepper = env.CLOSEROUTER_KEY_PEPPER;
  if (!keyPepper || keyPepper.length < 32) {
    throw new Error("CLOSEROUTER_KEY_PEPPER must contain at least 32 characters");
  }

  return {
    host,
    port: parsePositiveInteger(env.CLOSEROUTER_PORT, 8787, "CLOSEROUTER_PORT"),
    databasePath: resolve(env.CLOSEROUTER_DATABASE ?? "./closerouter.db"),
    adminToken,
    masterKey,
    keyPepper,
    bootstrapKey: env.CLOSEROUTER_BOOTSTRAP_KEY || undefined,
    contentLogging: env.CLOSEROUTER_CONTENT_LOGGING === "true",
    requestBodyLimitBytes: parsePositiveInteger(
      env.CLOSEROUTER_REQUEST_BODY_LIMIT_BYTES,
      10 * 1024 * 1024,
      "CLOSEROUTER_REQUEST_BODY_LIMIT_BYTES",
    ),
    upstreamTimeoutMs: parsePositiveInteger(
      env.CLOSEROUTER_UPSTREAM_TIMEOUT_MS,
      120_000,
      "CLOSEROUTER_UPSTREAM_TIMEOUT_MS",
    ),
  };
}
