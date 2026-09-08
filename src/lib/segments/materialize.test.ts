import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * materializeSegment must DIFF the member list, not rebuild it. The old
 * DELETE-all-then-INSERT had a zero-member window (no transactions on the
 * neon-http driver): an Omnisend push reading it then saw the whole audience as
 * leavers, mass-untagged them, and the next push re-added everyone — re-firing
 * the segment's push event for every member. These tests pin the diff
 * semantics: stayers keep their row (and addedAt), leavers go, joiners arrive.
 *
 * These three tests share ONE evolving segment on purpose — test 2's core
 * assertion (a stayer's addedAt survives a *re*-materialize) needs test 1's
 * first materialize to have stamped it — so state is seeded once in before()
 * and NOT reset between tests.
 */
let pg: PGlite;
let service: typeof import("./service");

before(async () => {
  // Real migrations (via installTestDb) create every table; resetTestDb gives a
  // clean base with the default org/project (which projectScope FKs reference).
  ({ pg } = await installTestDb());
  await resetTestDb();

  // Seed against the REAL schema: customer_metrics has many columns, so name the
  // two we set explicitly (the rest default). segments.slug and .criteria are
  // NOT NULL in the real schema (the hand-DDL left them nullable), and mode
  // defaults to 'dynamic' so materializeSegment evaluates the criteria.
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, total_spent) VALUES ('stay@x.com', 900), ('leave@x.com', 600), ('low@x.com', 100)`,
  );
  await pg.query(`INSERT INTO segments (slug, name, criteria) VALUES
    ('big-spenders', 'Big spenders', '{"match":"all","conditions":[{"field":"totalSpent","op":"gte","value":500}]}'::jsonb)`);

  service = await import("./service");
});

after(teardownTestDb);

const members = async () => {
  const { rows } = await pg.query<{ customer_key: string; added_at: string }>(
    `SELECT customer_key, added_at::text FROM segment_members WHERE segment_id = 1 ORDER BY customer_key`,
  );
  return rows as { customer_key: string; added_at: string }[];
};

test("first materialize fills the segment and stamps memberCount", async () => {
  const n = await service.materializeSegment(1);
  assert.equal(n, 2);
  assert.deepEqual((await members()).map((m) => m.customer_key), ["leave@x.com", "stay@x.com"]);
});

test("re-materialize diffs: stayer keeps addedAt, leaver removed, joiner added", async () => {
  const [before] = (await members()).filter((m) => m.customer_key === "stay@x.com");

  // leave@x.com drops below the threshold; join@x.com qualifies fresh.
  await pg.query(`UPDATE customer_metrics SET total_spent = 50 WHERE customer_key = 'leave@x.com'`);
  await pg.query(`INSERT INTO customer_metrics (customer_key, total_spent) VALUES ('join@x.com', 700)`);
  await new Promise((r) => setTimeout(r, 5)); // ensure a re-inserted row WOULD get a later timestamp

  const n = await service.materializeSegment(1);
  assert.equal(n, 2);
  const rows = await members();
  assert.deepEqual(rows.map((m) => m.customer_key), ["join@x.com", "stay@x.com"]);

  const stay = rows.find((m) => m.customer_key === "stay@x.com")!;
  // The old delete-all-then-insert rewrote every row with a fresh added_at; the
  // diff must leave a member who never left untouched.
  assert.equal(stay.added_at, before.added_at, "stayer's added_at must not be reset by a re-materialize");

  const { rows: seg } = await pg.query<{ member_count: number }>(`SELECT member_count FROM segments WHERE id = 1`);
  assert.equal((seg[0] as { member_count: number }).member_count, 2);
});

test("a segment whose criteria now match nobody empties out", async () => {
  await pg.query(`UPDATE customer_metrics SET total_spent = 10`);
  const n = await service.materializeSegment(1);
  assert.equal(n, 0);
  assert.equal((await members()).length, 0);
});
