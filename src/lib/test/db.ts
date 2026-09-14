/**
 * Shared PGlite test fixture — the REAL schema, not hand-written DDL.
 *
 * Boots an in-memory PGlite, applies every migration in drizzle/ (exactly what
 * production runs on deploy), and installs the `globalThis.__rovekiDb` holder
 * that src/db/index.ts hands to the whole app. Tests that previously CREATE'd
 * their own tables drifted from the live schema silently; this fixture makes
 * that class of bug impossible — if a migration changes a table, every test
 * using it sees the change on the next run.
 *
 * ORDERING TRAP: the holder must be installed BEFORE the module under test is
 * imported (module-level `getClient()` calls capture the holder). Use the
 * dynamic-import pattern:
 *
 *   let mod: typeof import("./thing");
 *   before(async () => {
 *     await installTestDb();
 *     mod = await import("./thing");
 *   });
 *   after(teardownTestDb);
 *
 * `resetTestDb()` truncates all public tables between tests (identity restart,
 * cascade) without re-running migrations.
 */
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@/db/schema";
import type { DB, SqlClient } from "@/db";

let pg: PGlite | null = null;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const MIGRATIONS = path.join(ROOT, "drizzle");

/**
 * Applying all migrations takes ~5s per test process (node --test = one
 * process per file), so the migrated data dir is dumped once and re-loaded
 * from cache. ~5s → ~150ms per file.
 *
 * The key hashes the migration SQL ITSELF, not just `meta/_journal.json`.
 * Keying on the journal alone looks sufficient — a new migration is a new
 * journal entry — but editing an existing .sql leaves the journal untouched,
 * and that is not a hypothetical: the documented way to give a new table its
 * touch trigger is to end its generated migration with
 * `SELECT ensure_touch_triggers();`, by hand, after drizzle-kit wrote the file.
 * With a journal-keyed cache every test then runs against a schema the
 * migrations no longer produce, and the guard that exists to catch the missing
 * trigger passes or fails on a stale snapshot. Hashing the files closes it.
 */
function cachePath(): string {
  const h = createHash("sha256");
  h.update(fs.readFileSync(path.join(MIGRATIONS, "meta", "_journal.json")));
  for (const name of fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    h.update(name);
    h.update(fs.readFileSync(path.join(MIGRATIONS, name)));
  }
  return path.join(ROOT, "node_modules", ".cache", "roveki-test-db", `${h.digest("hex").slice(0, 16)}.tar`);
}

export async function installTestDb(): Promise<{ pg: PGlite; db: DB }> {
  const cache = cachePath();
  if (fs.existsSync(cache)) {
    pg = new PGlite({ loadDataDir: new Blob([fs.readFileSync(cache)]) });
    await pg.waitReady;
  } else {
    pg = new PGlite(); // in-memory
    const bootstrap = drizzle(pg, { schema, casing: "snake_case" }) as unknown as DB;
    await migrate(bootstrap as never, { migrationsFolder: MIGRATIONS });
    const dump = await pg.dumpDataDir("none");
    fs.mkdirSync(path.dirname(cache), { recursive: true });
    // Atomic write: `node --test` runs ~one process per file, so on a COLD cache
    // dozens of workers migrate and write this same .tar at once. A plain
    // writeFileSync lets one worker read a half-written file (loadDataDir) and
    // boot a corrupt PGlite — which hangs for a minute then crashes the whole
    // run (the intermittent ELIFECYCLE flake). Write to a pid-unique temp and
    // rename (atomic on one filesystem) so a reader only ever sees a complete file.
    const tmp = `${cache}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, Buffer.from(await dump.arrayBuffer()));
    fs.renameSync(tmp, cache);
  }
  // Pin the session timezone to UTC — Neon/production sessions are UTC, but a
  // fresh PGlite inherits the HOST timezone (observed: Etc/GMT-1 on a CEST
  // machine). Un-pinned, session-TZ-dependent SQL (bare to_char/date_trunc on
  // timestamptz) renders differently in tests than in prod and can mask real
  // timezone bugs (that is exactly how the UTC cohort_month bug stayed green).
  await pg.query(`SET TIME ZONE 'UTC'`);
  const db = drizzle(pg, { schema, casing: "snake_case" }) as unknown as DB;
  const client: SqlClient = {
    query: (text, params) => pg!.query(text, params as unknown[]) as Promise<{ rows: never[] }>,
  };
  globalThis.__rovekiDb = {
    db,
    client,
    ready: Promise.resolve(),
    close: () => pg!.close(),
  };
  return { pg, db };
}

export async function resetTestDb(): Promise<void> {
  if (!pg) throw new Error("installTestDb() first");
  const { rows } = await pg.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename NOT LIKE '\\_\\_drizzle%'`,
  );
  if (rows.length) {
    await pg.query(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
  }
  // Migration 0028 seeds the default org/project rows that projectScope() FKs
  // reference — restore them so inserts keep working after a truncate.
  await pg.query(
    `INSERT INTO organizations (id, name, slug) VALUES ('default', 'Default Organization', 'default')
     ON CONFLICT (id) DO NOTHING`,
  );
  await pg.query(
    `INSERT INTO projects (id, org_id, name, slug) VALUES ('default', 'default', 'Default Project', 'default')
     ON CONFLICT (id) DO NOTHING`,
  );
}

export async function teardownTestDb(): Promise<void> {
  globalThis.__rovekiDb = undefined;
  if (pg) await pg.close();
  pg = null;
}
