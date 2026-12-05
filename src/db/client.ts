import { mkdirSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { drizzle as drizzlePg } from "drizzle-orm/postgres-js";
import { migrate as migratePg } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as schema from "./schema";

/**
 * One database type for the whole app. With DATABASE_URL set the app talks to
 * Postgres; without it, it runs an embedded Postgres (PGlite) stored in ./data,
 * so the ERP can be tried with no database server at all.
 */
export type Db = PgliteDatabase<typeof schema>;

const MIGRATIONS = path.join(process.cwd(), "drizzle");

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const sql = postgres(url, { max: 5 });
    const db = drizzlePg(sql, { schema });
    await migratePg(db, { migrationsFolder: MIGRATIONS });
    return withDemo(db as unknown as Db);
  }
  // Serverless hosts (Vercel) only allow writing to /tmp, and /tmp is wiped
  // between instances: fine for a preview, never for real data.
  const dir = process.env.PGLITE_DIR ?? (process.env.VERCEL ? "/tmp/pglite" : path.join(process.cwd(), "data", "pglite"));
  mkdirSync(dir, { recursive: true }); // PGlite only makes the last folder
  const client = new PGlite(dir);
  const db = drizzlePglite(client, { schema });
  await migratePglite(db, { migrationsFolder: MIGRATIONS });
  return withDemo(db);
}

/**
 * The demo company is added when SEED_DEMO=1, and always on a throwaway
 * database (a Vercel preview without DATABASE_URL), so a preview link shows a
 * working company instead of empty screens. It never runs twice.
 */
async function withDemo(db: Db): Promise<Db> {
  if (process.env.SEED_DEMO === "1" || usingTemporaryDatabase()) {
    const { seedDemo } = await import("@/demo/seed");
    const { seedExtras } = await import("@/demo/extras");
    await seedDemo(db);
    await seedExtras(db);
  }
  return db;
}

const g = globalThis as unknown as { __empireDb?: Promise<Db> };

/** True when data will not survive a restart: no DATABASE_URL on a serverless host. */
export const usingTemporaryDatabase = () => !process.env.DATABASE_URL && !!process.env.VERCEL;

/** Shared connection, opened and migrated once per process. */
export function getDb(): Promise<Db> {
  g.__empireDb ??= open();
  return g.__empireDb;
}

/** A fresh in-memory database, migrated: used by tests and the demo seed. */
export async function memoryDb(): Promise<Db> {
  const db = drizzlePglite(new PGlite(), { schema });
  await migratePglite(db, { migrationsFolder: MIGRATIONS });
  return db;
}
