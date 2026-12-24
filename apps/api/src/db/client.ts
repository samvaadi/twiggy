import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../drizzle");

export interface DbHandle {
  db: DB;
  close: () => Promise<void>;
}

/**
 * Opens the database and applies migrations.
 * - With a Postgres URL (Neon in production) uses node-postgres.
 * - Otherwise uses embedded PGlite (a directory, or ":memory:" for tests).
 */
export async function openDb(opts: { databaseUrl?: string; pgliteDir?: string }): Promise<DbHandle> {
  if (opts.databaseUrl) {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const pool = new Pool({
      connectionString: opts.databaseUrl, max: 10, keepAlive: true,
      connectionTimeoutMillis: 15_000, idleTimeoutMillis: 30_000, query_timeout: 30_000,
    });
    // Neon drops idle connections when it suspends. Without a listener that 'error' event would crash the process;
    // the pool already discards the dead client and opens a new one on the next query.
    pool.on("error", (e) => console.warn("Idle database connection dropped:", e.message));
    const db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
    return { db: db as unknown as DB, close: () => pool.end() };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const dir = opts.pgliteDir ?? ":memory:";
  const client = dir === ":memory:" ? new PGlite() : new PGlite(dir);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return { db: db as unknown as DB, close: () => client.close() };
}
