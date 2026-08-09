import { DatabaseSync } from "node:sqlite";
import { runMigrations } from "./migrations.js";

export interface OpenDatabaseOptions {
  migrate?: boolean;
  busyTimeoutMs?: number;
}

export function openDatabase(
  path: string,
  options: OpenDatabaseOptions = {},
): DatabaseSync {
  const db = new DatabaseSync(path, { enableForeignKeyConstraints: true });
  db.exec(`PRAGMA busy_timeout = ${asNonNegativeInteger(options.busyTimeoutMs ?? 5_000)}`);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  if (options.migrate !== false) runMigrations(db);
  return db;
}

function asNonNegativeInteger(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError("busyTimeoutMs must be a non-negative safe integer");
  }
  return value;
}

export function inTransaction<T>(db: DatabaseSync, operation: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
