// → src/lib/analytics/cohort-london.test.ts (audit A1, v0.5.119)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * REGRESSION (audit A1): cohort_month was bucketed in UTC while every other
 * cohort surface (deep-dive, companies, pulse) buckets in Europe/London — a
 * customer whose first order straddles London midnight during BST landed in a
 * DIFFERENT cohort on the profile page vs the deep-dive. Pins: a first order at
 * 2026-06-30T23:30:00Z (= 00:30 on 1 July, London) is cohort 2026-07.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let baseMetricsSql: typeof import("./recompute").baseMetricsSql;

const PAID = `'completed','processing'`;

before(async () => {
  ({ pg } = await installTestDb());
  ({ baseMetricsSql } = await import("./recompute"));
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("cohort_month buckets first orders in Europe/London, matching the deep-dive", async () => {
  // 23:30 UTC on 30 June = 00:30 BST on 1 July — a July cohort in store time.
  await pg.query(
    `INSERT INTO woo_orders (id, email_normalized, status, date_created, total, total_tax, first_name, last_name, email)
     VALUES (1, 'straddle@x.com', 'completed', '2026-06-30T23:30:00Z', 120, 20, 'S', 'T', 'straddle@x.com')`,
  );
  await pg.query(`INSERT INTO woo_order_items (id, order_id, total) VALUES (1, 1, 100)`);
  // A mid-winter order at 23:30 UTC stays in its month (UTC and London agree in GMT).
  await pg.query(
    `INSERT INTO woo_orders (id, email_normalized, status, date_created, total, total_tax, first_name, last_name, email)
     VALUES (2, 'winter@x.com', 'completed', '2026-01-15T23:30:00Z', 60, 10, 'W', 'I', 'winter@x.com')`,
  );
  await pg.query(`INSERT INTO woo_order_items (id, order_id, total) VALUES (2, 2, 50)`);

  await pg.query(`DELETE FROM customer_metrics`);
  await pg.query(baseMetricsSql(PAID));

  const { rows } = await pg.query<{ customer_key: string; cohort_month: string }>(
    `SELECT customer_key, cohort_month FROM customer_metrics ORDER BY customer_key`,
  );
  const byKey = new Map(rows.map((r) => [r.customer_key, r.cohort_month]));
  assert.equal(byKey.get("straddle@x.com"), "2026-07", "BST midnight-straddler lands in the LONDON month");
  assert.equal(byKey.get("winter@x.com"), "2026-01", "GMT orders unchanged");
});
