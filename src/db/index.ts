import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http";
import { Pool, type PoolConfig } from "pg";
import { drizzle as drizzleNodePg } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import * as schema from "./schema";
import { config } from "@/lib/config";

/**
 * Three-mode database, one interface.
 *
 *  - No DATABASE_URL        → PGlite, an embedded Postgres in `./.pgdata` (dev/tests).
 *  - A *.neon.tech URL      → Neon's serverless driver over HTTP (the Vercel path).
 *  - Any other Postgres URL → node-postgres over TCP: a container beside the app,
 *                             Supabase, RDS, or a plain server.
 *
 * The third mode exists because the HTTP driver only speaks to Neon's endpoint —
 * pointed at an ordinary Postgres it fails at connect time, which made
 * self-hosting impossible. All three expose the same `query(text, params)` raw
 * interface and the same Drizzle query-builder, so nothing downstream knows or
 * cares which one is live.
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

/** True when running against a real Postgres server rather than local PGlite. */
export const isHostedDb = Boolean(process.env.DATABASE_URL);

export type DbDriver = "pglite" | "neon" | "pg";

/**
 * Which driver a given URL needs.
 *
 * Neon is detected by hostname rather than assumed, because "DATABASE_URL is
 * set" used to mean "this is Neon" and that is no longer true. `DATABASE_DRIVER`
 * forces the choice for the cases the hostname cannot settle — a Neon instance
 * reached through a proxy, or a self-hosted Postgres on a .neon.tech CNAME.
 */
export function dbDriver(url = process.env.DATABASE_URL): DbDriver {
  if (!url) return "pglite";
  const forced = process.env.DATABASE_DRIVER?.trim().toLowerCase();
  if (forced === "neon" || forced === "pg") return forced;
  try {
    return new URL(url).hostname.endsWith(".neon.tech") ? "neon" : "pg";
  } catch {
    // An unparseable URL is a configuration error, not a reason to silently
    // fall back to the embedded database and look like it is working.
    return "pg";
  }
}

/**
 * TLS for the node-postgres pool.
 *
 * `sslmode` in the URL wins when present. Absent it, the host decides: a bare
 * hostname or loopback is the compose network or a local server, neither of
 * which terminates TLS, while anything with a public domain is a managed
 * provider that requires it. Verification is off because Supabase, Neon and RDS
 * all present certificates from CAs a slim container image does not carry;
 * mount a CA bundle and set `sslmode=verify-full` if you need the stronger
 * guarantee.
 */
function sslFor(url: string): PoolConfig["ssl"] {
  let host = "";
  let mode: string | null = null;
  try {
    const u = new URL(url);
    host = u.hostname;
    mode = u.searchParams.get("sslmode");
  } catch {
    return false;
  }
  if (mode === "disable") return false;
  if (mode === "verify-full" || mode === "verify-ca") return true;
  if (mode) return { rejectUnauthorized: false };
  const local = host === "localhost" || host === "127.0.0.1" || host === "::1" || !host.includes(".");
  return local ? false : { rejectUnauthorized: false };
}

type Holder = { db: DB; client: SqlClient; ready: Promise<void>; close: () => Promise<void> };

declare global {
  var __rovekiDb: Holder | undefined;
}

function create(): Holder {
  const url = process.env.DATABASE_URL;
  const driver = dbDriver(url);

  if (url && driver === "neon") {
    const sql = neon(url);
    const db = drizzleNeon(sql, { schema, casing: "snake_case" }) as unknown as DB;
    const client: SqlClient = {
      query: async (text, params) => ({
        rows: (await sql.query(text, (params ?? []) as never[])) as never[],
      }),
    };
    return { db, client, ready: Promise.resolve(), close: async () => {} };
  }

  if (url && driver === "pg") {
    // One pool per process, held on the global below so a hot reload or a
    // second import does not open a second set of connections. Keep `max`
    // modest: managed Postgres caps connections per project, and a container
    // that grabs 20 leaves nothing for migrations or a psql session.
    const pool = new Pool({
      connectionString: url,
      ssl: sslFor(url),
      max: Number(process.env.DATABASE_POOL_MAX ?? 10),
      // A pooled connection that outlives a PgBouncer transaction slot is a
      // connection the provider has already taken back.
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
    // An idle-client error (the server restarted, a proxy dropped us) reaches
    // no await and would otherwise take the process down as an uncaught
    // exception. pg replaces the client on its own; the log is all we need.
    pool.on("error", (err) => console.error("[db] idle client error:", err));
    const db = drizzleNodePg(pool, { schema, casing: "snake_case" }) as unknown as DB;
    const client: SqlClient = {
      query: async (text, params) => {
        const r = await pool.query(text, (params ?? []) as unknown[]);
        return { rows: r.rows as never[] };
      },
    };
    return { db, client, ready: Promise.resolve(), close: () => pool.end() };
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

/** Close the connection: ends the pg pool, closes PGlite, no-op for Neon's
 *  stateless HTTP driver. For CLI scripts and tests. */
export async function closeDb(): Promise<void> {
  if (globalThis.__rovekiDb) await globalThis.__rovekiDb.close();
}

export { schema };
