import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function requestId(req: IncomingMessage): string {
  const supplied = req.headers["x-closerouter-request-id"];
  if (typeof supplied === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(supplied)) return supplied;
  return `req_${randomUUID()}`;
}

export function bearerToken(req: IncomingMessage): string | null {
  const authorization = req.headers.authorization;
  if (!authorization) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  return match?.[1] ?? null;
}

export function safeTokenEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function readJsonBody(req: IncomingMessage, limitBytes: number): Promise<{body: Record<string, unknown>; rawBody: Buffer}> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += buffer.length;
    if (length > limitBytes) throw new HttpError(413, "request_too_large", "Request body is too large");
    chunks.push(buffer);
  }
  const rawBody = Buffer.concat(chunks);
  try {
    const parsed: unknown = JSON.parse(rawBody.toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("body must be an object");
    }
    return { body: parsed as Record<string, unknown>, rawBody };
  } catch {
    throw new HttpError(400, "invalid_json", "Request body must be valid JSON");
  }
}

export function sendJson(res: ServerResponse, statusCode: number, value: unknown, id?: string): void {
  const body = JSON.stringify(value);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    ...(id ? { "x-closerouter-request-id": id } : {}),
  });
  res.end(body);
}

export function sendOpenAIError(res: ServerResponse, error: HttpError, id: string): void {
  sendJson(res, error.statusCode, {
    error: {
      message: error.message,
      type: "closerouter_error",
      param: null,
      code: error.code,
    },
  }, id);
}
