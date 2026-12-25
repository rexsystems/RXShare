import "~/.server/config";

export type Statement = [sql: string, params?: any[]];

export interface DbResult { changes: number }

/** Everything is async so that a database on the network can be used. SQLite answers right away. */
export interface DatabaseAdapter {
  query<T = any>(sql: string, params?: any[]): Promise<T[]>;
  execute(sql: string, params?: any[]): Promise<DbResult>;
  /** Runs statements in order, all or nothing */
  transaction(statements: Statement[]): Promise<DbResult[]>;
  /** Creates or upgrades the tables */
  migrate(): Promise<void>;
  close(): Promise<void>;
}

export type DbType = "sqlite" | "mysql";

export function getDbType(): DbType {
  const t = (process.env.DB_TYPE || "sqlite").toLowerCase();
  if (t === "mysql" || t === "mariadb") return "mysql";
  return "sqlite";
}
