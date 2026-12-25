import { readFileSync } from "fs";
import mysql, { type Pool, type PoolConnection, type ResultSetHeader } from "mysql2/promise";
import type { DatabaseAdapter, Statement } from "./adapter";
import { columnUpdates, schemaFor } from "./migrations";

/** The few places where the shared SQL is written the SQLite way */
const translate = (sql: string) => sql.replace(/^\s*INSERT OR IGNORE\b/i, "INSERT IGNORE");

/**
 * Values are escaped into the query text by the driver. Objects and arrays would turn into SQL fragments there
 * (`email = {"email": 1}` matches every row), so only plain values get through. better-sqlite3 refuses the same ones.
 */
function plain(params: any[] = []): any[] {
  return params.map((p) => {
    if (p === undefined) throw new TypeError("Missing database parameter");
    if (p === null || typeof p === "string" || typeof p === "number" || typeof p === "bigint" || Buffer.isBuffer(p)) return p;
    if (typeof p === "boolean") return p ? 1 : 0;
    throw new TypeError("Database parameters have to be plain values");
  });
}

/** This machine, a private network, or a bare name such as a Docker service ("db") */
function isNearby(host: string): boolean {
  const h = host.toLowerCase();
  return !h.includes(".") || h.endsWith(".local") || h.endsWith(".internal") || /^(127|10)\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^(::1|f[cd])/.test(h);
}

/**
 * DB_SSL: "true" encrypts and checks the certificate, "skip-verify" encrypts without checking, "false" turns TLS off.
 * Unset, a database across the internet has to use verified TLS and one nearby is reached directly. MySQL 8 then hands
 * out a key to encrypt the password with, which is only safe to accept where nobody else sits on the network path.
 */
function security(host: string) {
  const mode = (process.env.DB_SSL || (isNearby(host) ? "false" : "true")).toLowerCase();
  if (mode === "false" || mode === "off") return { allowPublicKeyRetrieval: isNearby(host) };
  return { ssl: { rejectUnauthorized: mode !== "skip-verify", ...(process.env.DB_SSL_CA ? { ca: readFileSync(process.env.DB_SSL_CA, "utf8") } : {}) } };
}

export function createMysqlAdapter(): DatabaseAdapter {
  const host = process.env.DB_HOST || "localhost";
  const pool: Pool = mysql.createPool({
    host,
    ...security(host),
    port: parseInt(process.env.DB_PORT || "3306", 10),
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "rxshare",
    charset: "utf8mb4_bin",
    connectionLimit: 10,
    connectTimeout: 10_000,
    decimalNumbers: true, // SUM() should come back as a number, not text
    stringifyObjects: true,
    multipleStatements: false,
  });
  // Known quoting rules and strictness, whatever the server's defaults are. Queued ahead of the connection's first query.
  pool.on("connection", (c) => { void c.query("SET SESSION sql_mode = 'STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'"); });

  const run = async (on: Pool | PoolConnection, sql: string, params?: any[]) => {
    const [result] = await on.query(translate(sql), plain(params));
    return { changes: (result as ResultSetHeader).affectedRows ?? 0 };
  };

  return {
    async query<T>(sql: string, params?: any[]) { return (await pool.query(translate(sql), plain(params)))[0] as T[]; },
    execute: (sql, params) => run(pool, sql, params),
    async transaction(statements: Statement[]) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const results = [];
        for (const [sql, params] of statements) results.push(await run(conn, sql, params));
        await conn.commit();
        return results;
      } catch (err) {
        await conn.rollback().catch(() => {});
        throw err;
      } finally { conn.release(); }
    },
    async migrate() {
      const schema = schemaFor("mysql");
      const exec = async (sql: string) => {
        try { await pool.query(sql); }
        catch (err: any) { if (err.code !== "ER_DUP_FIELDNAME" && err.code !== "ER_DUP_KEYNAME") throw err; }
      };
      for (const sql of [...schema.tables, ...columnUpdates(schema), ...schema.indexes, ...schema.backfills]) await exec(sql);
    },
    async close() { await pool.end(); },
  };
}
