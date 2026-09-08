// → src/lib/backup/touch-triggers.test.ts (audit C2, v0.5.122)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { installTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * BUG CLASS (audit C2): incremental backups watermark on updated_at wherever the
 * column exists (backup/core.ts picks it first), but raw-SQL write paths — merge
 * and dedup re-keys, engine claim updates — mutate rows without bumping it, so
 * those edits never made it into an incremental archive. Migration 0084 rolls the
 * 0082 touch_updated_at trigger onto EVERY table with the column via a persistent
 * ensure_touch_triggers() sweep.
 *
 * This test enumerates the class from the live catalog, so a future table that
 * adds updated_at without ending its migration in `SELECT ensure_touch_triggers();`
 * fails here rather than silently shipping unbackupable edits.
 */

let pg: PGlite;

before(async () => {
  pg = (await installTestDb()).pg;
});
after(teardownTestDb);

async function tablesWithUpdatedAt(): Promise<string[]> {
  const res = await pg.query<{ table_name: string }>(
    `SELECT c.table_name
     FROM information_schema.columns c
     JOIN information_schema.tables tb
       ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
     WHERE c.table_schema = 'public' AND c.column_name = 'updated_at'
       AND tb.table_type = 'BASE TABLE'
     ORDER BY 1`,
  );
  return res.rows.map((r) => r.table_name);
}

test("every table with updated_at has the touch_updated_at trigger", async () => {
  const tables = await tablesWithUpdatedAt();
  // Sanity: the enumeration itself must not silently go hollow (31 as of 0084).
  assert.ok(tables.length >= 31, `expected ≥31 updated_at tables, saw ${tables.length}`);

  const trig = await pg.query<{ relname: string }>(
    `SELECT c.relname
     FROM pg_trigger tg
     JOIN pg_class c ON c.oid = tg.tgrelid
     JOIN pg_proc p ON p.oid = tg.tgfoid
     WHERE NOT tg.tgisinternal
       AND p.proname = 'touch_updated_at'
       AND (tg.tgtype & 2) = 2    -- BEFORE
       AND (tg.tgtype & 16) = 16  -- ... UPDATE
       AND (tg.tgtype & 1) = 1    -- FOR EACH ROW`,
  );
  const covered = new Set(trig.rows.map((r) => r.relname));
  const missing = tables.filter((t) => !covered.has(t));
  assert.deepEqual(
    missing,
    [],
    `tables with updated_at but no touch trigger — end the migration that added them with "SELECT ensure_touch_triggers();": ${missing.join(", ")}`,
  );
});

test("a raw-SQL re-key bumps updated_at (incremental backups see it)", async () => {
  // The exact C2 scenario: merge re-keys tasks.customer_key with raw SQL that
  // never mentions updated_at. Insert with a stale watermark, re-key, and the
  // trigger must advance it past the old value.
  await pg.query(
    `INSERT INTO tasks (title, created_by, customer_key, updated_at)
     VALUES ('touch-trigger probe', 1, 'old-key', '2020-01-01T00:00:00Z')`,
  );
  await pg.query(`UPDATE tasks SET customer_key = 'new-key' WHERE title = 'touch-trigger probe'`);
  const res = await pg.query<{ updated_at: string }>(
    `SELECT updated_at::text FROM tasks WHERE title = 'touch-trigger probe'`,
  );
  assert.equal(res.rows.length, 1);
  const bumped = new Date(res.rows[0].updated_at);
  assert.ok(
    bumped.getTime() > Date.parse("2021-01-01T00:00:00Z"),
    `updated_at not bumped by raw-SQL update: ${res.rows[0].updated_at}`,
  );
  await pg.query(`DELETE FROM tasks WHERE title = 'touch-trigger probe'`);
});
