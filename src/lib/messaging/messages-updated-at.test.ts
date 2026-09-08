import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * messages.updated_at (migration 0082): a BEFORE UPDATE trigger advances it on
 * EVERY update, so incremental backups watermark on it instead of re-dumping the
 * whole messages table each run (backup/core.ts). Runs on the real fixture, so
 * it also proves the hand-written trigger in the migration applies under PGlite.
 */
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let core: typeof import("@/lib/backup/core");

before(async () => {
  ({ pg } = await installTestDb());
  core = await import("@/lib/backup/core");
});
beforeEach(resetTestDb);
after(teardownTestDb);

async function insertMessage(): Promise<number> {
  const { rows } = await pg.query<{ id: number }>(
    `INSERT INTO messages (org_id, project_id, channel, body, direction, status)
     VALUES ('default', 'default', 'sms', 'hi', 'out', 'sent') RETURNING id`,
  );
  return rows[0].id;
}

test("the trigger advances updated_at on UPDATE", async () => {
  const id = await insertMessage();
  const first = (await pg.query<{ updated_at: string }>(`SELECT updated_at FROM messages WHERE id = $1`, [id])).rows[0]
    .updated_at;
  assert.ok(first, "updated_at is set on INSERT (default now())");

  await new Promise((r) => setTimeout(r, 20));
  await pg.query(`UPDATE messages SET status = 'delivered' WHERE id = $1`, [id]);

  const second = (await pg.query<{ updated_at: string }>(`SELECT updated_at FROM messages WHERE id = $1`, [id])).rows[0]
    .updated_at;
  assert.ok(new Date(second) > new Date(first), "updated_at advanced on UPDATE (trigger fired)");
});

test("an unrelated update still bumps updated_at (any column, any path)", async () => {
  const id = await insertMessage();
  const first = (await pg.query<{ updated_at: string }>(`SELECT updated_at FROM messages WHERE id = $1`, [id])).rows[0]
    .updated_at;
  await new Promise((r) => setTimeout(r, 20));
  // Touch a different column — the trigger must fire regardless of what changed.
  await pg.query(`UPDATE messages SET error = 'boom' WHERE id = $1`, [id]);
  const second = (await pg.query<{ updated_at: string }>(`SELECT updated_at FROM messages WHERE id = $1`, [id])).rows[0]
    .updated_at;
  assert.ok(new Date(second) > new Date(first), "trigger fires on any UPDATE, not just status");
});

test("backup now watermarks messages on updatedAt (was a full re-dump)", () => {
  const messages = core.tableRegistry().find((t) => t.name === "messages");
  assert.ok(messages, "messages is in the backup registry");
  assert.deepEqual(
    messages!.watermark,
    { column: "updatedAt", kind: "date" },
    "messages is now incrementally backed up by updatedAt, not re-dumped in full each run",
  );
});
