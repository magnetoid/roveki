import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import * as schema from "./schema";
import { config } from "@/lib/config";

/**
 * Dual-mode database:
 *  - Local dev (no DATABASE_URL): PGlite, an embedded Postgres in `./.pgdata`.
 *  - Hosted / Vercel (DATABASE_URL set): Neon serverless Postgres over HTTP.
 * Both expose the same `query(text, params)` raw interface and the same Drizzle
 * query-builder, so the rest of the app is driver-agnostic.
 */
export interface SqlClient {
  query<T = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ): Promise<{ rows: T[] }>;
}

export type DB = PgDatabase<
  PgQueryResultHKT,
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>;

/** True when running against hosted Postgres (Neon) rather than local PGlite. */
export const isHostedDb = Boolean(process.env.DATABASE_URL);

type Holder = { db: DB; client: SqlClient; ready: Promise<void>; close: () => Promise<void> };

declare global {
  var __rovekiDb: Holder | undefined;
}

function create(): Holder {
  if (process.env.DATABASE_URL) {
    const sql = neon(process.env.DATABASE_URL);
    const db = drizzleNeon(sql, { schema, casing: "snake_case" }) as unknown as DB;
    const client: SqlClient = {
      query: async (text, params) => ({
        rows: (await sql.query(text, (params ?? []) as never[])) as never[],
      }),
    };
    return { db, client, ready: Promise.resolve(), close: async () => {} };
  }

  const pg = new PGlite(config.db.dir);
  const db = drizzlePglite(pg, { schema, casing: "snake_case" }) as unknown as DB;
  const client: SqlClient = {
    query: (text, params) => pg.query(text, params as unknown[]) as Promise<{ rows: never[] }>,
  };
  return { db, client, ready: pg.waitReady.then(() => undefined), close: () => pg.close() };
}

function holder(): Holder {
  return (globalThis.__rovekiDb ??= create());
}

export function getClient(): SqlClient {
  return holder().client;
}

export async function getDb(): Promise<DB> {
  const h = holder();
  await h.ready;
  return h.db;
}

export async function dbReadyNow(): Promise<void> {
  await holder().ready;
}

/** Close the local PGlite connection (no-op for hosted Neon). For CLI scripts. */
export async function closeDb(): Promise<void> {
  if (globalThis.__rovekiDb) await globalThis.__rovekiDb.close();
}

export { schema };
