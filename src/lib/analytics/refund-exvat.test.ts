import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { REFUND_EXVAT_SQL } from "./config";
import { normalizeCostText } from "../billing/costs";

/**
 * Partial refunds must reduce customer spend on the same EX-VAT basis spend is
 * measured on. `refunded_total` is inc-VAT; line-item totals are ex-VAT —
 * subtracting one from the other over-penalises by the VAT rate. These tests
 * run the exact exported expression + the order_spend deduction shape against
 * the REAL migrated schema (woo_orders / woo_order_items), not hand-DDL.
 */
let pg: PGlite;

before(async () => {
  ({ pg } = await installTestDb());
});

beforeEach(async () => {
  await resetTestDb();

  // woo_order_items.id is a plain integer PK (not serial) under the real
  // schema, so every item row needs an explicit id. woo_orders has many more
  // columns than the SQL touches, so inserts are column-qualified.

  // £500 inc-VAT order (£100 tax → £400 ex-VAT in line items), £120 inc-VAT refunded.
  await pg.query(
    `INSERT INTO woo_orders (id, email_normalized, status, date_created, total, total_tax, refunded_total)
     VALUES (1, 'a@x.com', 'completed', now(), 500, 100, 120)`,
  );
  await pg.query(`INSERT INTO woo_order_items (id, order_id, total) VALUES (101, 1, 250), (102, 1, 150)`);
  // No refund.
  await pg.query(
    `INSERT INTO woo_orders (id, email_normalized, status, date_created, total, total_tax, refunded_total)
     VALUES (2, 'a@x.com', 'completed', now(), 250, 50, NULL)`,
  );
  await pg.query(`INSERT INTO woo_order_items (id, order_id, total) VALUES (201, 2, 200)`);
  // Refund recorded LARGER than the order (data glitch) — must clamp, never go negative.
  await pg.query(
    `INSERT INTO woo_orders (id, email_normalized, status, date_created, total, total_tax, refunded_total)
     VALUES (3, 'a@x.com', 'completed', now(), 100, 20, 150)`,
  );
  await pg.query(`INSERT INTO woo_order_items (id, order_id, total) VALUES (301, 3, 80)`);
  // Zero-total order — the proration must not divide by zero.
  await pg.query(
    `INSERT INTO woo_orders (id, email_normalized, status, date_created, total, total_tax, refunded_total)
     VALUES (4, 'a@x.com', 'completed', now(), 0, 0, 10)`,
  );
});

after(teardownTestDb);

test("refund converts to ex-VAT by the order's own tax fraction", async () => {
  const { rows } = await pg.query<{ v: string }>(
    `SELECT (${REFUND_EXVAT_SQL})::numeric(10,2)::text AS v FROM woo_orders WHERE id = 1`,
  );
  // 120 × (500 − 100) / 500 = 96.00
  assert.equal((rows[0] as { v: string }).v, "96.00");
});

test("no refund → 0; oversized refund clamps to the order total; zero-total order → 0", async () => {
  const { rows } = await pg.query<{ id: number; v: string }>(
    `SELECT id, (${REFUND_EXVAT_SQL})::numeric(10,2)::text AS v FROM woo_orders WHERE id IN (2,3,4) ORDER BY id`,
  );
  const byId = Object.fromEntries(rows.map((r) => [(r as { id: number }).id, (r as { v: string }).v]));
  assert.equal(byId[2], "0.00", "no refund");
  assert.equal(byId[3], "80.00", "LEAST clamps: 100 × 80/100 = 80, not 150-based");
  assert.equal(byId[4], "0.00", "zero-total order can't divide by zero");
});

test("order_spend shape: per-order spend is items minus the ex-VAT refund, floored at 0", async () => {
  const { rows } = await pg.query<{ id: number; v: string }>(
    `WITH paid_orders AS (
       SELECT id, ${REFUND_EXVAT_SQL} AS refund_exvat FROM woo_orders WHERE status IN ('completed','processing')
     )
     SELECT po.id, GREATEST(COALESCE(SUM(i.total::numeric), 0) - po.refund_exvat, 0)::numeric(10,2)::text AS v
       FROM paid_orders po LEFT JOIN woo_order_items i ON i.order_id = po.id
      GROUP BY po.id, po.refund_exvat ORDER BY po.id`,
  );
  const byId = Object.fromEntries(rows.map((r) => [(r as { id: number }).id, (r as { v: string }).v]));
  assert.equal(byId[1], "304.00", "400 items − 96 refund");
  assert.equal(byId[2], "200.00", "untouched");
  assert.equal(byId[3], "0.00", "80 items − 80 clamped refund, floored at zero");
});

test("normalizeCostText: European decimals no longer ×100, thousands still stripped", () => {
  assert.equal(normalizeCostText("12,50"), "12.50");
  assert.equal(normalizeCostText("€1.234,56"), "1234.56");
  assert.equal(normalizeCostText("1,299.00"), "1299.00");
  assert.equal(normalizeCostText("£1,299.00"), "1299.00");
  assert.equal(normalizeCostText("12.50"), "12.50");
  assert.equal(normalizeCostText(""), "");
  assert.equal(Number.isFinite(Number(normalizeCostText("abc"))), false, "junk still rejected");
});

/**
 * Deep sweep 2026-08-01: admin integrity check #3 ("total_spent = Σ line-item
 * totals") compared refund-netted spend against GROSS line totals with a £1
 * tolerance. On this very fixture that is 504 vs 680 — a £176 FAIL that no
 * amount of correct data could clear, so the panel showed a permanent red.
 *
 * A check that can never pass is worse than no check: a genuine future drift in
 * total_spent is indistinguishable from the standing false alarm.
 *
 * This pins the INVARIANT the check now asserts — that the spend column and the
 * order-derived figure agree once both net refunds — using the same exported
 * REFUND_EXVAT_SQL the route imports, so the two cannot drift apart again by
 * one of them being restated.
 */
test("spend reconciliation only holds when BOTH sides net refunds", async () => {
  const { baseMetricsSql } = await import("./recompute");
  await pg.query(baseMetricsSql(`'completed','processing'`));

  const sum = async (sql: string) => Number((await pg.query<{ v: string }>(sql)).rows[0]!.v);

  const spend = await sum(
    `SELECT round(coalesce(sum(total_spent::numeric),0),2)::text v FROM customer_metrics`,
  );
  // The route's expected side, net of refunds — per ORDER, because
  // REFUND_EXVAT_SQL derives from woo_orders and joining line items first would
  // multiply it by the line count (order 1 has two lines: it would subtract 96
  // twice).
  const netExpected = await sum(
    `WITH po AS (
        SELECT o.id, ${REFUND_EXVAT_SQL} AS refund_exvat FROM woo_orders o
         WHERE o.status IN ('completed','processing') AND o.email_normalized IS NOT NULL
      ),
      per_order AS (
        SELECT GREATEST(coalesce(sum(i.total::numeric),0) - MAX(po.refund_exvat), 0) AS net
          FROM po LEFT JOIN woo_order_items i ON i.order_id = po.id GROUP BY po.id
      )
      SELECT round(coalesce(sum(net),0),2)::text v FROM per_order`,
  );
  const grossExpected = await sum(
    `SELECT round(coalesce(sum(i.total::numeric),0),2)::text v
       FROM woo_order_items i JOIN woo_orders o ON o.id = i.order_id
      WHERE o.status IN ('completed','processing') AND o.email_normalized IS NOT NULL`,
  );

  assert.ok(Math.abs(spend - netExpected) <= 1, `net basis reconciles: ${spend} vs ${netExpected}`);
  assert.ok(
    Math.abs(spend - grossExpected) > 1,
    `the OLD gross basis must still be provably wrong on this fixture (${spend} vs ${grossExpected}) — ` +
      `if these ever agree the fixture has lost its refund and this test proves nothing`,
  );
});
