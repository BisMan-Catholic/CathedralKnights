import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { MIGRATIONS, SCHEMA, type DB, type SqlArg } from "../db.js";

/** node:sqlite implementation of DB, for Docker, local dev and tests. */
export function openSqlite(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  for (const [table, column, definition] of MIGRATIONS) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
  return {
    async all<T>(sql: string, ...args: SqlArg[]) {
      return db.prepare(sql).all(...args) as T[];
    },
    async get<T>(sql: string, ...args: SqlArg[]) {
      return db.prepare(sql).get(...args) as T | undefined;
    },
    async run(sql: string, ...args: SqlArg[]) {
      const r = db.prepare(sql).run(...args);
      return { lastRowId: Number(r.lastInsertRowid), changes: Number(r.changes) };
    },
    async batch(statements) {
      db.exec("BEGIN");
      try {
        for (const [sql, args] of statements) db.prepare(sql).run(...args);
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
