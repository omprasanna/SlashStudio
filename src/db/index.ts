import { Pool } from "@neondatabase/serverless";
import { attachDatabasePool } from "@vercel/functions";
import { drizzle, type NeonDatabase } from "drizzle-orm/neon-serverless";
import * as schema from "./schema";

type GlobalWithPostgres = typeof globalThis & {
  __slashstudioPgPool?: Pool;
  __slashstudioPgDb?: NeonDatabase<typeof schema>;
};

const globalForDb = globalThis as GlobalWithPostgres;

export type AppDatabase = NeonDatabase<typeof schema>;

export function getPool(): Pool {
  if (globalForDb.__slashstudioPgPool) {
    return globalForDb.__slashstudioPgPool;
  }

  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not configured. Connect Neon Postgres in Vercel or set DATABASE_URL in .env.local."
    );
  }

  const pool = new Pool({ connectionString });
  attachDatabasePool(pool);
  globalForDb.__slashstudioPgPool = pool;
  return pool;
}

export function getDb(): AppDatabase {
  if (globalForDb.__slashstudioPgDb) {
    return globalForDb.__slashstudioPgDb;
  }

  const instance = drizzle(getPool(), { schema });
  globalForDb.__slashstudioPgDb = instance;
  return instance;
}

export function firstRow<T>(rows: T[]): T | undefined {
  return rows[0];
}

export * from "./schema";
