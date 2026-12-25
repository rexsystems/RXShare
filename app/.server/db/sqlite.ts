import Database from "better-sqlite3";
import { existsSync, mkdirSync } from "fs";
import { dirname, join } from "path";
import type { DatabaseAdapter, Statement } from "./adapter";
import { foldText } from "./dialect";
import { columnUpdates, schemaFor } from "./migrations";

export function createSqliteAdapter(): DatabaseAdapter {
  const path = process.env.DATABASE_PATH || join(process.cwd(), "data", "database.db");
  if (!existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  // fold('Reykjavík') = 'reykjavik': lets people search without typing accents
  db.function("fold", { deterministic: true }, (s: unknown) => foldText(s));

  const run = (sql: string, params: any[] = []) => ({ changes: db.prepare(sql).run(...params).changes });

  return {
    async query<T>(sql: string, params: any[] = []) { return db.prepare(sql).all(...params) as T[]; },
    async execute(sql, params) { return run(sql, params); },
    async transaction(statements: Statement[]) { return db.transaction(() => statements.map(([sql, params]) => run(sql, params)))(); },
    async migrate() {
      const schema = schemaFor("sqlite");
      const exec = (sql: string) => {
        try { db.exec(sql); } catch (err: any) { if (!/duplicate column name/i.test(err.message)) throw err; }
      };
      schema.tables.forEach(exec);
      columnUpdates(schema).forEach(exec);
      rebuildShortLinks(db);
      schema.indexes.forEach(exec);
      schema.backfills.forEach(exec);
    },
    async close() { db.close(); },
  };
}

/** Early versions required upload_id, but short links can point at other sites too. SQLite cannot relax a column in place. */
function rebuildShortLinks(db: Database.Database) {
  const column = (db.prepare("PRAGMA table_info(short_links)").all() as any[]).find((c) => c.name === "upload_id");
  if (column?.notnull !== 1) return;
  const { table } = schemaFor("sqlite");
  db.transaction(() => {
    db.exec("DROP TABLE IF EXISTS short_links_old");
    db.exec("ALTER TABLE short_links RENAME TO short_links_old");
    db.exec(table("short_links"));
    db.exec("INSERT OR IGNORE INTO short_links (id, code, upload_id, user_id, external_url, clicks, created_at) SELECT id, code, upload_id, user_id, external_url, clicks, created_at FROM short_links_old");
    db.exec("DROP TABLE short_links_old");
  })();
}
