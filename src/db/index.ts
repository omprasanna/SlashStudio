import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { getDatabasePath } from "./paths";
import * as schema from "./schema";

type GlobalWithSqlite = typeof globalThis & {
  __slashstudioSqlite?: Database.Database;
  __slashstudioDb?: BetterSQLite3Database<typeof schema>;
};

const globalForDb = globalThis as GlobalWithSqlite;

function createSqliteConnection(): Database.Database {
  const dbPath = getDatabasePath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const client = new Database(dbPath);
  client.pragma("busy_timeout = 5000");
  client.pragma("journal_mode = WAL");
  client.pragma("foreign_keys = ON");
  client.pragma("synchronous = NORMAL");
  return client;
}

export const sqlite: Database.Database =
  globalForDb.__slashstudioSqlite ?? createSqliteConnection();

// SQLite's built-in lower() only folds ASCII characters. Register a
// deterministic JavaScript lowercase function so gallery search remains
// Unicode case-insensitive.
sqlite.function("unicode_lower", { deterministic: true }, (value: unknown) =>
  typeof value === "string" ? value.toLowerCase() : ""
);

export const db: BetterSQLite3Database<typeof schema> =
  globalForDb.__slashstudioDb ?? drizzle(sqlite, { schema });

globalForDb.__slashstudioSqlite = sqlite;
globalForDb.__slashstudioDb = db;

export * from "./schema";
