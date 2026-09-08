import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import type { SegmentCriteria } from "./types";

/**
 * Segment membership must reflect the database RIGHT NOW, not the last time the
 * nightly pipeline materialized `segment_members`. These tests change a contact
 * and assert the answer changes on the very next read, with no materialize step.
 *
 * Runs against the REAL migrated schema (shared test fixture), so the columns
 * customer_metrics/customer_tags actually carry in production are the ones under
 * test — no hand-rolled DDL to drift from the live tables.
 */
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let evaluate: typeof import("./evaluate");

const vip: SegmentCriteria = { match: "all", conditions: [{ field: "hasTag", op: "eq", tag: "VIP" }] };
const bigSpender: SegmentCriteria = { match: "all", conditions: [{ field: "totalSpent", op: "gte", value: 500 }] };

before(async () => {
  ({ pg } = await installTestDb());
  evaluate = await import("./evaluate");
});

// Clean DB per test, then re-seed the two base contacts the suite reads
// (a@x.com = £900/3 orders, b@x.com = £100/1). org_id/project_id/source and the
// count columns all fall back to their schema defaults.
beforeEach(async () => {
  await resetTestDb();
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, total_spent, orders_count) VALUES ('a@x.com', 900, 3), ('b@x.com', 100, 1)`,
  );
});

after(teardownTestDb);

const SEGS = () => [
  { id: 1, criteria: vip },
  { id: 2, criteria: bigSpender },
];

test("membership reflects a tag added moments ago — no materialize needed", async () => {
  assert.deepEqual([...(await evaluate.matchingSegmentIds(SEGS(), "a@x.com"))], [2], "starts in big-spender only");

  await pg.query(`INSERT INTO customer_tags (customer_key, tag) VALUES ('a@x.com', 'VIP')`);

  const after = await evaluate.matchingSegmentIds(SEGS(), "a@x.com");
  assert.deepEqual([...after].sort(), [1, 2], "VIP applies immediately");
});

test("membership drops the contact as soon as the reason is removed", async () => {
  await pg.query(`DELETE FROM customer_tags WHERE customer_key = 'a@x.com' AND tag = 'VIP'`);
  const ids = await evaluate.matchingSegmentIds(SEGS(), "a@x.com");
  assert.deepEqual([...ids], [2], "removing the tag removes the segment on the next read");
});

test("each segment's params stay bound to its own clause when combined", async () => {
  // The combined statement renumbers each clause's $n placeholders; a bug there
  // would silently cross-wire one segment's value into another's comparison.
  const segs = [
    { id: 10, criteria: { match: "all", conditions: [{ field: "totalSpent", op: "gte", value: 500 }] } as SegmentCriteria },
    { id: 20, criteria: { match: "all", conditions: [{ field: "totalSpent", op: "lt", value: 500 }] } as SegmentCriteria },
    { id: 30, criteria: { match: "all", conditions: [{ field: "hasTag", op: "eq", tag: "GOLD" }] } as SegmentCriteria },
  ];
  assert.deepEqual([...(await evaluate.matchingSegmentIds(segs, "a@x.com"))], [10], "£900 → gte 500 only");
  assert.deepEqual([...(await evaluate.matchingSegmentIds(segs, "b@x.com"))], [20], "£100 → lt 500 only");
});

test("countMatchingMany returns a live count per segment in one query", async () => {
  await pg.query(`INSERT INTO customer_tags (customer_key, tag) VALUES ('b@x.com', 'VIP')`);
  const counts = await evaluate.countMatchingMany(SEGS());
  assert.equal(counts.get(1), 1, "one VIP right now");
  assert.equal(counts.get(2), 1, "one big spender");

  await pg.query(`INSERT INTO customer_metrics (customer_key, total_spent, orders_count) VALUES ('c@x.com', 5000, 9)`);
  const after = await evaluate.countMatchingMany(SEGS());
  assert.equal(after.get(2), 2, "a new qualifying contact is counted on the next read");
});

test("an incomplete segment contributes nobody, even when combined", async () => {
  const segs = [
    { id: 1, criteria: vip },
    { id: 99, criteria: { match: "all", conditions: [{ field: "notHasTag", op: "eq" }] } as SegmentCriteria },
  ];
  const ids = await evaluate.matchingSegmentIds(segs, "a@x.com");
  assert.ok(!ids.has(99), "a tag-less notHasTag must not match everyone here either");
  const counts = await evaluate.countMatchingMany(segs);
  assert.equal(counts.get(99), 0);
});

test("one corrupt segment is excluded — it can't take everyone else's badges down", async () => {
  // Before per-segment isolation, buildWhere throwing on an unknown field (a
  // criteria row written by an older DSL, or hand-edited jsonb) made the ONE
  // combined statement throw — 500ing badges and counts for every segment.
  const segs = [
    { id: 2, criteria: bigSpender },
    { id: 66, criteria: { match: "all", conditions: [{ field: "noSuchField", op: "eq", value: 1 }] } as unknown as SegmentCriteria },
  ];
  const ids = await evaluate.matchingSegmentIds(segs, "a@x.com");
  assert.ok(ids.has(2), "the healthy segment still evaluates");
  assert.ok(!ids.has(66), "the corrupt one matches nobody");
  const counts = await evaluate.countMatchingMany(segs);
  assert.ok((counts.get(2) ?? 0) > 0, "healthy count still live");
  assert.equal(counts.get(66), 0, "corrupt segment counts zero");
});

test("no segments → no queries, empty result", async () => {
  assert.equal((await evaluate.matchingSegmentIds([], "a@x.com")).size, 0);
  assert.equal((await evaluate.countMatchingMany([])).size, 0);
});
