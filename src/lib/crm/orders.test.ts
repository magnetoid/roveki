import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Regression test for orderStatusCounts (Store Pulse orders widget + /orders).
 * A prior version summed the total column as `NULLIF(o.total, '')::numeric`, but
 * `woo_orders.total` is numeric(14,4) — Postgres const-folds `''::numeric` at
 * plan time and throws `invalid input syntax for type numeric: ""`, EVEN on an
 * empty table, 500ing both surfaces. This guards that the query runs and sums
 * correctly against the real column type.
 *
 * Runs against the REAL migrated schema via the shared fixture — so the query is
 * pinned to the production column types, not hand-rolled DDL.
 */
let pg: PGlite;
let orders: typeof import("./orders");

before(async () => {
  ({ pg } = await installTestDb());
  await pg.query("SET TIME ZONE 'UTC'");
  orders = await import("./orders");
});

beforeEach(resetTestDb);

after(teardownTestDb);

test("orderStatusCounts does not throw on an empty table", async () => {
  const rows = await orders.orderStatusCounts();
  assert.deepEqual(rows, []);
});

test("orderStatusCounts sums the numeric total per status (NULL totals ignored)", async () => {
  // woo_orders.id is the WooCommerce order id (integer PK, no serial default),
  // so seeds supply it explicitly; org_id/project_id default to the 'default'
  // org+project that resetTestDb seeds.
  await pg.query(`INSERT INTO woo_orders (id, number, email_normalized, status, total, date_created) VALUES
    (1, '1001', 'a@x.com', 'completed', 100.50, now()),
    (2, '1002', 'b@x.com', 'completed', 9.50, now()),
    (3, '1003', 'c@x.com', 'cancelled', 40.00, now()),
    (4, '1004', 'd@x.com', 'completed', NULL, now())`);
  const rows = await orders.orderStatusCounts();
  const byStatus = Object.fromEntries(rows.map((r) => [r.status, r]));
  assert.equal(byStatus.completed.count, 3);
  assert.equal(Number(byStatus.completed.total), 110); // 100.50 + 9.50 + NULL
  assert.equal(byStatus.cancelled.count, 1);
  assert.equal(Number(byStatus.cancelled.total), 40);
});

/**
 * The `?q=` filter on /orders.
 *
 * It used to OR across three tables at once — woo_orders, customer_metrics and
 * customer_contact — which Postgres has to resolve by building the joins and
 * then filtering, scanning both CRM tables in full for every search. It is now
 * a subquery, and the risk of that rewrite is the same one the palette had:
 * quietly losing the terms that live in the other tables.
 *
 * /orders has one trap the palette does not. An order can carry an email that
 * has a customer_contact row but NO customer_metrics row (a contact created by
 * hand, or one whose metrics have not been recomputed yet). Hanging the company
 * lookup off customer_metrics — the obvious way to write it — loses that order.
 */
async function seedSearchFixture() {
  await pg.query(`INSERT INTO customer_metrics (customer_key, email, first_name, last_name) VALUES
    ('bob@x.com', 'bob@x.com', 'Roberta', 'Smythe')`);
  await pg.query(`INSERT INTO customer_contact (customer_key, company) VALUES
    ('bob@x.com',                'Highbury Skin'),
    ('ghost@only-contact.com',   'Bright Skin Clinic Annex')`);
  await pg.query(`INSERT INTO woo_orders (id, number, email_normalized, first_name, last_name, status, total, date_created) VALUES
    (1, 'W-1001', 'bob@x.com',              'Bob',  'Smith', 'completed', 10, now()),
    (2, 'W-1002', 'ghost@only-contact.com', NULL,   NULL,    'completed', 20, now()),
    (3, 'W-1003', NULL,                     NULL,   NULL,    'completed', 30, now())`);
}

const ids = (r: { rows: { id: number }[] }) => r.rows.map((o) => o.id).sort();

test("q matches a customer name that differs from the name on the order", async () => {
  // The order says "Bob Smith"; the CRM record says "Roberta Smythe". Searching
  // the CRM name must still find the order — that is the whole reason the
  // customer_metrics term exists.
  await seedSearchFixture();
  assert.deepEqual(ids(await orders.listOrders({ q: "smythe" })), [1]);
  assert.deepEqual(ids(await orders.listOrders({ q: "smith" })), [1], "the order's own name still matches");
});

test("q matches an order whose contact has NO customer_metrics row", async () => {
  // Order 2's email exists only in customer_contact. This fails on any rewrite
  // that joins the two arms together, or hangs the company arm off
  // customer_metrics.
  await seedSearchFixture();
  assert.deepEqual(ids(await orders.listOrders({ q: "annex" })), [2]);
});

test("q matches by order number when the order has no email at all", async () => {
  // Order 3 has a NULL email_normalized, so `NULL IN (subquery)` is NULL — not
  // true, not false. It must still be reachable by its number, and must never
  // be dragged in by a customer term.
  await seedSearchFixture();
  assert.deepEqual(ids(await orders.listOrders({ q: "W-1003" })), [3]);
  assert.deepEqual(ids(await orders.listOrders({ q: "highbury" })), [1], "a company term does not pull in the NULL-email order");
});

test("the reported total agrees with the rows returned", async () => {
  // The count query and the page query share MATCH but are now built from
  // different joins. If they ever diverge, the pagination lies.
  await seedSearchFixture();
  for (const q of ["annex", "smythe", "W-100", "highbury", undefined]) {
    const res = await orders.listOrders({ q, limit: 200 });
    assert.equal(res.total, res.rows.length, `total disagreed with rows for q=${String(q)}`);
  }
});

test("orderStatusCounts applies the same q filter as the list", async () => {
  await seedSearchFixture();
  const counts = await orders.orderStatusCounts({ q: "annex" });
  const summed = counts.reduce((n, r) => n + r.count, 0);
  assert.equal(summed, (await orders.listOrders({ q: "annex", limit: 200 })).total);
});

test("a one-character q is ignored rather than matching nearly everything", async () => {
  // Every other search surface requires two characters. Critically, an empty
  // string must not reach the SQL: an order with no contact evaluates the name
  // term as `'' ILIKE '%%'`, which is TRUE, so `q=''` would behave as a filter
  // that matches everything by accident rather than by design.
  await seedSearchFixture();
  assert.deepEqual(ids(await orders.listOrders({ q: "W" })), [1, 2, 3], "one character = no filter");
  assert.deepEqual(ids(await orders.listOrders({ q: "" })), [1, 2, 3]);
  assert.deepEqual(ids(await orders.listOrders({ q: "zzz" })), [], "a real term still filters");
});
