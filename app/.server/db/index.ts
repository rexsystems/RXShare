import { existsSync, mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { getDbType, type DatabaseAdapter, type DbResult, type Statement } from "./adapter";

const dataDir = join(process.cwd(), "data");
const setupMarker = join(dataDir, ".setup-done");

let ready: Promise<DatabaseAdapter> | null = null;

export function isFirstRun(): boolean {
  return !existsSync(setupMarker);
}

export function markSetupDone(): void {
  if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });
  writeFileSync(setupMarker, new Date().toISOString(), "utf-8");
}

async function open(): Promise<DatabaseAdapter> {
  const db = getDbType() === "mysql" ? (await import("./mysql")).createMysqlAdapter() : (await import("./sqlite")).createSqliteAdapter();
  try {
    await db.migrate();
    return db;
  } catch (err) {
    await db.close().catch(() => {});
    throw err;
  }
}

/** Connects and prepares the tables on first use. A failed attempt is not remembered, so a database that starts later is picked up. */
export function initDatabase(): Promise<DatabaseAdapter> {
  ready ??= open().catch((err) => {
    ready = null;
    console.error(`[rxshare] The ${getDbType() === "mysql" ? "MySQL" : "SQLite"} database is not available:`, err?.message);
    throw err;
  });
  return ready;
}

/** Drops the connection, so the next query opens one with the current settings. Used when the setup wizard picks a database. */
export async function resetDatabase(): Promise<void> {
  const old = ready;
  ready = null;
  await old?.then((db) => db.close()).catch(() => {});
}

export async function query<T = any>(sql: string, params?: any[]): Promise<T[]> {
  return (await initDatabase()).query<T>(sql, params);
}
export async function queryOne<T = any>(sql: string, params?: any[]): Promise<T | undefined> {
  return (await query<T>(sql, params))[0];
}
export async function execute(sql: string, params?: any[]): Promise<DbResult> {
  return (await initDatabase()).execute(sql, params);
}
export async function transaction(statements: Statement[]): Promise<DbResult[]> {
  return (await initDatabase()).transaction(statements);
}
