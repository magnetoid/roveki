import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Manual segments are hand-curated: their members live in segment_members and
 * must survive materialize (the rule engine must never evaluate them away). This
 * is the core guarantee behind the "Manual" segment type.
 *
 * Runs on the shared real-migration fixture (drizzle/*.sql), not hand-DDL — the
 * segments / segment_members / customer_metrics tables come from production
 * migrations, so any schema drift surfaces here.
 */
let pg: PGlite;
let svc: typeof import("./service");

before(async () => {
  ({ pg } = await installTestDb());
  svc = await import("./service");
});

after(teardownTestDb);

beforeEach(resetTestDb);

async function makeManualSegment(): Promise<number> {
  const { rows } = await pg.query<{ id: number }>(
    `INSERT INTO segments (slug, name, mode, criteria) VALUES ('m','Manual','manual','{"match":"all","conditions":[]}'::jsonb) RETURNING id`,
  );
  return rows[0].id;
}

test("addManualMembers adds contacts and updates the count", async () => {
  const id = await makeManualSegment();
  const n = await svc.addManualMembers(id, ["a@x.com", "b@x.com", "a@x.com"]); // dup collapses
  assert.equal(n, 2);
  const keys = await svc.manualMemberKeys(id);
  assert.deepEqual([...keys].sort(), ["a@x.com", "b@x.com"]);
  const seg = await svc.getSegment(id);
  assert.equal(seg?.memberCount, 2);
});

test("materialize NEVER evaluates a manual segment's members away", async () => {
  const id = await makeManualSegment();
  await svc.addManualMembers(id, ["a@x.com", "b@x.com"]);
  // These contacts match no rule and aren't in customer_metrics at all — a
  // dynamic materialize would delete them. Manual mode must keep them.
  const count = await svc.materializeSegment(id);
  assert.equal(count, 2);
  assert.deepEqual([...(await svc.manualMemberKeys(id))].sort(), ["a@x.com", "b@x.com"]);
});

test("removeManualMember drops one contact and updates the count", async () => {
  const id = await makeManualSegment();
  await svc.addManualMembers(id, ["a@x.com", "b@x.com"]);
  await svc.removeManualMember(id, "a@x.com");
  assert.deepEqual(await svc.manualMemberKeys(id), ["b@x.com"]);
  assert.equal((await svc.getSegment(id))?.memberCount, 1);
});

test("createSegment(manual) needs no conditions; createSegment(dynamic) still does", async () => {
  const m = await svc.createSegment({ name: "Hand list", mode: "manual", criteria: { match: "all", conditions: [] } });
  assert.equal(m.mode, "manual");
  await assert.rejects(
    () => svc.createSegment({ name: "Empty dyn", mode: "dynamic", criteria: { match: "all", conditions: [] } }),
    /at least one condition/,
  );
});
