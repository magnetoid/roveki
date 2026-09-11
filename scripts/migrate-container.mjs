/**
 * Apply migrations from inside the container, before the server starts.
 *
 * Plain JavaScript on purpose. The production image ships Next's standalone
 * output — no TypeScript sources, no tsx, no build tooling — so the migrator
 * cannot be `src/db/migrate.ts`. Bundling that file at build time was the
 * alternative and it pulls in the app's schema, the PGlite wasm and a bundler
 * that is only a transitive dependency. None of that is needed here: Drizzle
 * migrations are raw SQL replayed from ./drizzle, so this needs a connection
 * and nothing else.
 *
 * `src/db/migrate.ts` remains the one to run locally (`pnpm db:migrate`), where
 * it also covers PGlite and Neon. This file is the container's narrow case:
 * a Postgres server reached over TCP.
 *
 * Safe to run on every boot — Drizzle records what it has applied and skips it.
 */
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("[migrate] DATABASE_URL is not set");
  process.exit(1);
}

/**
 * Mirrors sslFor() in src/db/index.ts — keep the two in step.
 *
 * An explicit sslmode wins. Otherwise the host decides: a bare hostname (the
 * compose service name `db`) or loopback speaks plain TCP, while a public
 * hostname is a managed provider that requires TLS. Verification is off because
 * Supabase, Neon and RDS present CAs this image does not carry.
 */
function ssl() {
  let host = "";
  let mode = null;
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

// A single connection, not a pool: this process applies migrations and exits.
const pool = new Pool({ connectionString: url, ssl: ssl(), max: 1, connectionTimeoutMillis: 15_000 });

try {
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  console.log("[migrate] ✓ schema up to date");
} catch (err) {
  console.error("[migrate] ✗ failed:", err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
