import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Integration tests for the backup engine against the shared real-migration
 * PGlite fixture (installTestDb applies every drizzle/*.sql migration, so the
 * whole live schema exists; getDb reads globalThis.__rovekiDb lazily, so the
 * module under test is imported AFTER the fixture is installed).
 *
 * Covers the failure that broke prod backups — an unbounded single-query dump
 * of a heavy table — by asserting the chunked dump paths return complete,
 * identical data across page boundaries (keyset on serial PKs, stable OFFSET
 * on composite keys), plus per-table fault isolation (tables this DB doesn't
 * have land in tableErrors instead of sinking the run), the upsert round-trip,
 * serial-sequence bumping, incremental watermarks, and archive checksums.
 *
 * Fault-isolation setup: on the real-migration fixture EVERY table exists, so
 * the original hand-DDL's trick of only CREATE-ing two tables no longer yields
 * "missing" tables. We DROP two in-scope leaf tables (`feedback`, `audit_log` —
 * nothing FKs to them, and neither is in the engine's EXCLUDED set) to
 * reproduce exactly the drift the `archive.partial` / per-table `tableErrors`
 * assertions pin: the schema knows a table this database doesn't have (an
 * unapplied migration), and one such table must not sink the whole archive.
 */

const NOTES = 1234; // > 2 full pages of 500 → exercises keyset pagination
const TAGS = 600; // > 1 page → exercises composite-PK OFFSET pagination

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let core: typeof import("./core");

before(async () => {
  ({ pg } = await installTestDb());
  await pg.query("SET TIME ZONE 'UTC'");
  // Simulate "the schema knows this table, this DB doesn't have it" (see header).
  await pg.query("DROP TABLE IF EXISTS feedback");
  await pg.query("DROP TABLE IF EXISTS audit_log");
  core = await import("./core");
});

beforeEach(async () => {
  await resetTestDb();
  // Seeds sit firmly in the past so incremental tests can add strictly-newer
  // rows. org_id/project_id fall back to their 'default' column DEFAULT, whose
  // organizations('default')/projects('default') rows resetTestDb re-seeds;
  // author_id/body are the notes table's real NOT NULL columns.
  await pg.query(`INSERT INTO notes (customer_key, author_id, body, created_at, updated_at)
    SELECT 'c' || (n % 40), 1, 'seed note ' || n,
           now() - interval '10 days' + (n || ' seconds')::interval,
           now() - interval '10 days' + (n || ' seconds')::interval
    FROM generate_series(1, ${NOTES}) AS n`);
  await pg.query(`INSERT INTO customer_tags (customer_key, tag, created_by, created_at)
    SELECT 'c' || n, 'tag-' || (n % 7), 1, now() - interval '10 days'
    FROM generate_series(1, ${TAGS}) AS n`);
});

after(teardownTestDb);

test("full dump pages across chunk boundaries and returns every row", async () => {
  const { archive, manifest, tableErrors } = await core.buildArchive("full");

  assert.equal(manifest.notes, NOTES, "keyset-paginated table dumps completely");
  assert.equal(manifest.customer_tags, TAGS, "offset-paginated composite-PK table dumps completely");

  const ids = (archive.tables.notes as { id: number }[]).map((r) => r.id);
  assert.equal(ids.length, new Set(ids).size, "no duplicate rows across page boundaries");
  assert.equal(Math.min(...ids), 1);
  assert.equal(Math.max(...ids), NOTES);

  // Tables the schema knows but this DB doesn't have are isolated, not fatal.
  assert.equal(archive.partial, true);
  assert.ok(Object.keys(tableErrors).length > 0, "missing tables recorded per-table");
  assert.ok(!("notes" in tableErrors) && !("customer_tags" in tableErrors));
  assert.ok(!("woo_orders" in tableErrors), "excluded tables are never attempted");
});

test("column drift: a schema column absent from the DB is omitted, not fatal", async () => {
  // Reproduces the prod incident: a migration added `email_accounts.provider` to
  // the schema but hadn't reached Neon, so `select().from()` named a column the
  // DB lacked and that table's whole dump threw. Simulate the same shape on notes.
  await pg.query("ALTER TABLE notes DROP COLUMN is_private");
  try {
    const { archive, manifest, tableErrors, driftWarnings } = await core.buildArchive("full");
    assert.ok(!("notes" in tableErrors), "drifted table still dumps rather than failing the run");
    assert.equal(manifest.notes, NOTES, "every row still captured despite the missing column");
    assert.ok(
      (archive.tables.notes as Record<string, unknown>[]).every((r) => !("isPrivate" in r)),
      "the absent column is simply left out of each dumped row",
    );
    assert.deepEqual(driftWarnings.notes, ["is_private"], "drift is surfaced as a warning, not an error");
  } finally {
    await pg.query("ALTER TABLE notes ADD COLUMN is_private boolean NOT NULL DEFAULT false");
  }
});

test("incremental dump honors the stored watermark", async () => {
  const first = await core.buildArchive("full");
  assert.ok(typeof first.watermarks.notes === "string", "notes watermark is the max updatedAt ISO");

  const none = await core.buildArchive("incremental", first.watermarks);
  assert.equal(none.manifest.notes, 0, "nothing changed → nothing dumped");

  await pg.query(`INSERT INTO notes (customer_key, author_id, body)
    SELECT 'cX', 1, 'fresh ' || n FROM generate_series(1, 5) AS n`);
  const fresh = await core.buildArchive("incremental", first.watermarks);
  assert.equal(fresh.manifest.notes, 5, "only rows past the watermark are dumped");
});

test("restore round-trip: upserts heal deletes and edits, sequences advance", async () => {
  const { archive } = await core.buildArchive("full");

  await pg.query("DELETE FROM notes WHERE id <= 100");
  await pg.query("UPDATE notes SET body = 'MANGLED' WHERE id = 500");
  await pg.query("DELETE FROM customer_tags WHERE customer_key = 'c1'");

  const totals = await core.applyArchive(archive);
  assert.ok((totals.notes ?? 0) >= NOTES, "every archived note row applied");

  const count = await pg.query("SELECT count(*)::int AS n FROM notes");
  assert.ok((count.rows[0] as { n: number }).n >= NOTES, "deleted rows are back");
  const healed = await pg.query("SELECT body FROM notes WHERE id = 500");
  assert.equal((healed.rows[0] as { body: string }).body, "seed note 500", "edited row healed from archive");
  const tag = await pg.query("SELECT count(*)::int AS n FROM customer_tags WHERE customer_key = 'c1'");
  assert.equal((tag.rows[0] as { n: number }).n, 1, "composite-PK row restored");

  // Serial sequence was bumped past the restored max id — new inserts don't collide.
  const inserted = await pg.query(
    "INSERT INTO notes (customer_key, author_id, body) VALUES ('cZ', 1, 'post-restore') RETURNING id",
  );
  const newId = (inserted.rows[0] as { id: number }).id;
  const max = await pg.query("SELECT max(id)::int AS m FROM notes WHERE id <> $1", [newId]);
  assert.ok(newId > (max.rows[0] as { m: number }).m, "sequence advanced past restored ids");
});

test("#2: a secondary-unique collision skips only that archived row — the restore doesn't abort", async () => {
  // Two inbound messages; messages carries a serial PK AND a partial unique index
  // messages_inbound_external_uq on (external_id, coalesce(mailbox_id,-1)) for
  // direction='in'. The archive captures both.
  await pg.query(
    `INSERT INTO messages (id, channel, direction, external_id, body, status)
     VALUES (100, 'sms', 'in', 'SM_ABC', 'archived-abc', 'received'),
            (101, 'sms', 'in', 'SM_XYZ', 'archived-xyz', 'received')`,
  );
  const { archive } = await core.buildArchive("full");

  // Simulate the real DR scenario: the originals were erased and a Twilio retry
  // re-inserted the SAME SID under a DIFFERENT pk (250). Restoring the archive's
  // id=100 (external_id SM_ABC) now collides on the unique index held by id=250 —
  // NOT on the PK arbiter (100 is free), so the untransacted restore used to abort.
  await pg.query("DELETE FROM messages WHERE id IN (100, 101)");
  await pg.query(
    `INSERT INTO messages (id, channel, direction, external_id, body, status)
     VALUES (250, 'sms', 'in', 'SM_ABC', 'live-abc', 'received')`,
  );

  await assert.doesNotReject(() => core.applyArchive(archive), "restore completes despite the collision");

  const rows = await pg.query<{ id: number; body: string }>(
    "SELECT id, body FROM messages WHERE id IN (100, 101, 250) ORDER BY id",
  );
  const byId = new Map(rows.rows.map((r) => [r.id, r.body]));
  assert.equal(byId.has(100), false, "the colliding archived row is skipped (live row keeps the SID)");
  assert.equal(byId.get(101), "archived-xyz", "the non-colliding archived row still lands");
  assert.equal(byId.get(250), "live-abc", "the live row is untouched");
});

test("fileStamp renders a clear, filename-safe date and time", () => {
  assert.equal(core.fileStamp("2026-07-07T16:20:11.123Z"), "2026-07-07_16-20-11");
  assert.match(core.fileStamp(new Date("2026-01-02T03:04:05.000Z").toISOString()), /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/);
});

test("archiveChecksum is stable and tamper-evident", () => {
  const a = Buffer.from("backup-bytes");
  const b = Buffer.from("backup-bytez");
  assert.equal(core.archiveChecksum(a), core.archiveChecksum(a));
  assert.match(core.archiveChecksum(a), /^[0-9a-f]{64}$/);
  assert.notEqual(core.archiveChecksum(a), core.archiveChecksum(b));
});
