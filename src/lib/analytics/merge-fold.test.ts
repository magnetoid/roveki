import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * A merge must PERSIST across syncs: the Woo mirror keeps re-importing the
 * duplicate identity's orders under the old email forever, and the metrics
 * rebuild folds them into the surviving key through customer_aliases (foldedCk).
 * These tests run the real exported baseMetricsSql against Postgres semantics.
 */
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let baseMetricsSql: typeof import("./recompute").baseMetricsSql;
let foldedCk: typeof import("./recompute").foldedCk;
const PAID = `'completed','processing'`;

// Seed the raw Woo mirror + alias table for a merge scenario. The real schema
// (applied by installTestDb) has org_id/project_id (default 'default') and more
// columns than the old hand-DDL, so every insert names its columns explicitly;
// woo_order_items.id is a plain integer PK (not serial) so ids are supplied.
async function seed() {
  // The surviving contact: one £200 order in 2025.
  await pg.query(
    `INSERT INTO woo_orders
       (id, email_normalized, status, date_created, total, total_tax, refunded_total, first_name, last_name, email, customer_id)
     VALUES (1, 'winner@x.com', 'completed', '2025-06-01T10:00:00Z', 240, 40, NULL, 'Win', 'Ner', 'winner@x.com', 11)`,
  );
  await pg.query(`INSERT INTO woo_order_items (id, order_id, total) VALUES (1, 1, 200)`);
  // The duplicate identity: £100 earlier + £50 later — re-imported by every sync.
  await pg.query(
    `INSERT INTO woo_orders
       (id, email_normalized, status, date_created, total, total_tax, refunded_total, first_name, last_name, email, customer_id)
     VALUES (2, 'dupe@x.com', 'completed', '2024-01-10T10:00:00Z', 120, 20, NULL, 'Du', 'Pe', 'dupe@x.com', 22)`,
  );
  await pg.query(`INSERT INTO woo_order_items (id, order_id, total) VALUES (2, 2, 100)`);
  await pg.query(
    `INSERT INTO woo_orders
       (id, email_normalized, status, date_created, total, total_tax, refunded_total, first_name, last_name, email, customer_id)
     VALUES (3, 'dupe@x.com', 'processing', '2025-07-01T10:00:00Z', 60, 10, NULL, 'Du', 'Pe', 'dupe@x.com', 22)`,
  );
  await pg.query(`INSERT INTO woo_order_items (id, order_id, total) VALUES (3, 3, 50)`);
  // An unrelated customer, untouched by any alias.
  await pg.query(
    `INSERT INTO woo_orders
       (id, email_normalized, status, date_created, total, total_tax, refunded_total, first_name, last_name, email, customer_id)
     VALUES (4, 'other@x.com', 'completed', '2025-05-01T10:00:00Z', 36, 6, NULL, 'O', 'Ther', 'other@x.com', 33)`,
  );
  await pg.query(`INSERT INTO woo_order_items (id, order_id, total) VALUES (4, 4, 30)`);

  await pg.query(`INSERT INTO customer_aliases (old_key, new_key) VALUES ('dupe@x.com', 'winner@x.com')`);
}

before(async () => {
  ({ pg } = await installTestDb());
  ({ baseMetricsSql, foldedCk } = await import("./recompute"));
});

beforeEach(async () => {
  await resetTestDb();
  await seed();
});

after(teardownTestDb);

test("MERGE FOLD: the duplicate's orders rebuild under the surviving key", async () => {
  await pg.query(`DELETE FROM customer_metrics`);
  await pg.query(baseMetricsSql(PAID));

  const { rows } = await pg.query<{ customer_key: string; paid: number; spent: string; first: string }>(
    `SELECT customer_key, paid_orders_count AS paid, total_spent::numeric(10,2)::text AS spent,
            to_char(first_order_at, 'YYYY-MM-DD') AS first
       FROM customer_metrics ORDER BY customer_key`,
  );
  const byKey = new Map(rows.map((r) => [r.customer_key, r]));

  // No row may exist for the merged-away identity — this is THE persistence bug.
  assert.equal(byKey.has("dupe@x.com"), false, "merged-away key must not resurrect");

  const winner = byKey.get("winner@x.com");
  assert.ok(winner, "surviving key present");
  assert.equal(winner.paid, 3, "all three orders fold into the winner");
  assert.equal(winner.spent, "350.00", "spend combines across both identities");
  assert.equal(winner.first, "2024-01-10", "first order comes from the merged identity's history");

  // Unrelated customers are untouched by the fold.
  assert.equal(byKey.get("other@x.com")?.paid, 1);
});

test("MERGE FOLD: no aliases = byte-identical grouping (fold is a no-op)", async () => {
  await pg.query(`DELETE FROM customer_aliases`);
  await pg.query(`DELETE FROM customer_metrics`);
  await pg.query(baseMetricsSql(PAID));
  const { rows } = await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM customer_metrics`);
  assert.equal(rows[0].n, 3, "three separate customers without aliases");
  // Restore for any later test.
  await pg.query(`INSERT INTO customer_aliases (old_key, new_key) VALUES ('dupe@x.com', 'winner@x.com')`);
});

test("foldedCk maps only aliased keys", async () => {
  const { rows } = await pg.query<{ ck: string }>(
    `SELECT DISTINCT ${foldedCk()} AS ck FROM woo_orders ORDER BY ck`,
  );
  assert.deepEqual(rows.map((r) => r.ck), ["other@x.com", "winner@x.com"]);
});

test("MERGE FOLD: a raw order read agrees with the folded metrics", async () => {
  // The bug this pins: derived figures folded the merge, RAW reads of woo_orders
  // did not. One Contact-360 page therefore contradicted itself — a header
  // reading "3 orders · £350" (from customer_metrics) above an Orders panel
  // listing the single £200 order, with profitability and product history
  // computed over that £200 too.
  const { customerKeyMatchSql } = await import("@/lib/crm/alias");

  const plain = await pg.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM woo_orders o WHERE o.email_normalized = $1`,
    ["winner@x.com"],
  );
  assert.equal(plain.rows[0].n, "1", "the un-folded read is what the profile used to show");

  const folded = await pg.query<{ n: string; total: string }>(
    `SELECT count(*)::text AS n, sum(o.total)::numeric(10,2)::text AS total
       FROM woo_orders o WHERE ${customerKeyMatchSql("o.email_normalized", "$1")}`,
    ["winner@x.com"],
  );
  assert.equal(folded.rows[0].n, "3", "the folded read matches paid_orders_count");
  assert.equal(folded.rows[0].total, "420.00", "and carries the merged identity's money");

  // The merged-away key must not pull the survivor's orders back the other way:
  // asking for the OLD key returns only what the store still files under it.
  const reverse = await pg.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM woo_orders o WHERE ${customerKeyMatchSql("o.email_normalized", "$1")}`,
    ["dupe@x.com"],
  );
  assert.equal(reverse.rows[0].n, "2", "folding is directional — old key never gains the winner's orders");
});

test("MERGE FOLD: spend-window segments see the merged identity's recent spend", async () => {
  // customer_metrics.total_spent folded the merge, but the spentInLastDays
  // segment condition matched raw orders on the surviving key alone — so a
  // customer whose recent spend sits entirely under the old key scored zero and
  // silently dropped out of every "big spender" audience.
  const { rows } = await pg.query<{ spend: string }>(
    `SELECT COALESCE(SUM(GREATEST(per.items_total, 0)), 0)::numeric(10,2)::text AS spend FROM (
        SELECT (SELECT COALESCE(SUM(i.total::numeric), 0) FROM woo_order_items i WHERE i.order_id = o.id) AS items_total
          FROM woo_orders o
         WHERE ${foldedCk("o.email_normalized")} = $1 AND o.status IN ('completed','processing')
      ) per`,
    ["winner@x.com"],
  );
  assert.equal(rows[0].spend, "350.00", "all three orders count toward the surviving key's window spend");
});
