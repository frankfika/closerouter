export type SqlRow = Record<string, unknown>;

export function bool(value: unknown): boolean {
  return value === 1;
}

export function nullableString(value: unknown): string | null {
  return value == null ? null : String(value);
}

export function jsonObject<T extends object>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  return JSON.parse(String(value)) as T;
}
