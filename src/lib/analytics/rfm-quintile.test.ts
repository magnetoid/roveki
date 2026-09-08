import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { quintileSql } from "./recompute";

/**
 * The RFM scores drive segment membership, health bands and the Omnisend push, so
 * they must be (a) equal for equal customers and (b) stable across recomputes.
 *
 * These run the REAL shipped expression (`quintileSql`) against real Postgres via
 * PGlite — the previous NTILE(5) implementation fails every assertion here.
 *
 * The fixture rows live in the real, migration-backed `customer_metrics` table
 * (its `recency_days` / `paid_orders_count` / `total_spent` columns are exactly
 * what `quintileSql` scores in production), so this test now boots the shared
 * migration fixture instead of hand-rolling its own scratch table.
 */
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];

before(async () => {
  ({ pg } = await installTestDb());
});

after(teardownTestDb);

// A deliberately tie-heavy base, mirroring the real shape: most customers bought once.
// org_id/project_id default to the 'default' org+project that resetTestDb re-seeds.
beforeEach(async () => {
  await resetTestDb();
  const seed = (ck: string, recency: number, paidOrders: number, spent: number) =>
    pg.query(
      `INSERT INTO customer_metrics (customer_key, recency_days, paid_orders_count, total_spent)
       VALUES ($1, $2, $3, $4)`,
      [ck, recency, paidOrders, spent],
    );
  for (let i = 0; i < 7; i++) {
    await seed(`peer${i}`, 10, 1, 50);
  }
  await seed("big1", 1, 20, 5000);
  await seed("big2", 2, 15, 4000);
  await seed("big3", 3, 12, 3000);
});

type Row = { ck: string; s: number };
const score = async (orderBy: string, table = "customer_metrics"): Promise<Row[]> =>
  (await pg.query<Row>(`SELECT customer_key AS ck, ${quintileSql(orderBy)} AS s FROM ${table}`)).rows;
const peersOf = (rows: Row[]) => rows.filter((r) => r.ck.startsWith("peer")).map((r) => r.s);
const scoreOf = (rows: Row[], ck: string) => rows.find((r) => r.ck === ck)!.s;

test("identical customers always get an identical score (NTILE split these 1/2/3/4)", async () => {
  const f = await score("paid_orders_count ASC");
  assert.equal(new Set(peersOf(f)).size, 1, `7 identical one-time buyers must share one f_score, got ${peersOf(f)}`);
});

test("a peer group anchors at the BOTTOM of its range — one-time buyers score 1, not 4", async () => {
  const f = await score("paid_orders_count ASC");
  assert.deepEqual(peersOf(f), [1, 1, 1, 1, 1, 1, 1]);
});

test("direction is preserved: best buyer scores 5, most-recent scores 5, stale scores 1", async () => {
  const f = await score("paid_orders_count ASC");
  const m = await score("total_spent ASC");
  const r = await score("recency_days DESC");
  assert.equal(scoreOf(f, "big1"), 5, "20 orders → top frequency quintile");
  assert.equal(scoreOf(m, "big1"), 5, "£5000 → top monetary quintile");
  assert.equal(scoreOf(r, "big1"), 5, "ordered 1 day ago → top recency quintile");
  assert.ok(peersOf(r).every((v) => v === 1), "stale customers → bottom recency quintile");
});

test("scores are stable across physical row order (no unspecified-order flapping)", async () => {
  const baseline = await score("paid_orders_count ASC");
  await pg.query(`CREATE TABLE shuffled AS SELECT * FROM customer_metrics ORDER BY random()`);
  const after = await score("paid_orders_count ASC", "shuffled");
  for (const row of after) {
    assert.equal(row.s, scoreOf(baseline, row.ck), `${row.ck} must score the same regardless of row order`);
  }
});

test("every score stays within the 1-5 band", async () => {
  for (const col of ["recency_days DESC", "paid_orders_count ASC", "total_spent ASC"]) {
    for (const row of await score(col)) {
      assert.ok(row.s >= 1 && row.s <= 5, `${col} produced out-of-band score ${row.s}`);
    }
  }
});
