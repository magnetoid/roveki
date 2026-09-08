import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import type { SegmentCriteria } from "./types";

/**
 * `spentInLastDays` — the filter that took production down.
 *
 * It compiled to a scalar subquery correlated on m.customer_key, so Postgres ran
 * it once per customer: ~33k executions, each scanning the window's orders and
 * summing that order's line items in a further nested subquery. On real data it
 * did not finish inside 30 seconds. Because listSegments() counts every segment
 * live, one such segment made the contact record, the automation and campaign
 * builders, the product page and the export page all time out.
 *
 * It is now aggregated ONCE and matched as a set. That is a real semantic hazard
 * and the reason for most of these tests: a set contains only customers who HAVE
 * orders in the window. Everyone else is absent — but their spend is not unknown,
 * it is zero, which the old COALESCE(...,0) said out loud. Lose that and "spent
 * under £300" silently stops matching everyone who bought nothing, i.e. most of
 * the book.
 */
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let evaluate: typeof import("./evaluate");

const spent = (op: string, value: number, days = 90): SegmentCriteria => ({
  match: "all",
  conditions: [{ field: "spentInLastDays", op: op as never, days, value }],
});

before(async () => {
  ({ pg } = await installTestDb());
  evaluate = await import("./evaluate");
});
after(teardownTestDb);

beforeEach(async () => {
  await resetTestDb();
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, total_spent) VALUES
       ('big@x.com', 0), ('small@x.com', 0), ('none@x.com', 0), ('old@x.com', 0), ('refunded@x.com', 0)`,
  );
  // big: 500 ex-VAT inside the window. small: 100. old: 500 but 200 days ago.
  // none: no orders at all. refunded: 400 ex-VAT with half refunded.
  await pg.query(
    `INSERT INTO woo_orders (id, status, total, total_tax, refunded_total, email_normalized, date_created) VALUES
       (1, 'completed', 600, 100, NULL, 'big@x.com',      now() - interval '10 days'),
       (2, 'completed', 120,  20, NULL, 'small@x.com',    now() - interval '10 days'),
       (3, 'completed', 600, 100, NULL, 'old@x.com',      now() - interval '200 days'),
       (4, 'completed', 480,  80, 240,  'refunded@x.com', now() - interval '10 days')`,
  );
  await pg.query(
    `INSERT INTO woo_order_items (id, order_id, product_id, name, quantity, total) VALUES
       (10, 1, 1, 'P', 1, 500), (11, 2, 1, 'P', 1, 100), (12, 3, 1, 'P', 1, 500), (13, 4, 1, 'P', 1, 400)`,
  );
});

const keys = async (c: SegmentCriteria) => (await evaluate.matchingKeys(c)).sort();

test("counts only orders inside the window", async () => {
  // old@ spent 500 but 200 days ago, so it must not count in a 90-day window.
  assert.deepEqual(await keys(spent("gte", 500)), ["big@x.com"]);
});

test("a customer with NO orders still counts as zero, not as absent", async () => {
  // The whole hazard of the set-based rewrite, in one assertion.
  const under = await keys(spent("lt", 300));
  assert.ok(under.includes("none@x.com"), "a customer who never ordered has spent 0, and 0 < 300");
  assert.ok(under.includes("old@x.com"), "orders outside the window leave 0 inside it");
  assert.ok(under.includes("small@x.com"), "100 < 300");
  assert.ok(!under.includes("big@x.com"), "500 is not < 300");
});

test("lte and gte agree at the boundary", async () => {
  assert.ok((await keys(spent("lte", 100))).includes("small@x.com"), "100 <= 100");
  assert.ok((await keys(spent("gte", 100))).includes("small@x.com"), "100 >= 100");
  assert.ok(!(await keys(spent("gt", 100))).includes("small@x.com"), "100 is not > 100");
});

test("refunds are deducted EX-VAT before comparing", async () => {
  // Order 4: 400 ex-VAT of line items, 240 inc-VAT refunded on a 480/80 order
  //   -> ex-VAT refund = 240 * (480-80)/480 = 200. Net = 200.
  // Deducting the inc-VAT 240 instead would leave 160 and flip both assertions.
  assert.ok((await keys(spent("gte", 200))).includes("refunded@x.com"));
  assert.ok(!(await keys(spent("gt", 200))).includes("refunded@x.com"));
});

test("zero-spend customers are included by every operator that zero satisfies", async () => {
  for (const [op, value, shouldMatch] of [
    ["lt", 300, true],
    ["lte", 0, true],
    ["eq", 0, true],
    ["ne", 500, true],
    ["gte", 0, true],
    ["gt", 0, false],
    ["gte", 1, false],
    ["eq", 500, false],
  ] as [string, number, boolean][]) {
    const has = (await keys(spent(op, value))).includes("none@x.com");
    assert.equal(has, shouldMatch, `never-ordered customer with ${op} ${value} should ${shouldMatch ? "" : "not "}match`);
  }
});

test("an incomplete condition still matches nobody", async () => {
  // The fail-closed guard predates this rewrite and must survive it: a missing
  // window would otherwise mean a zero-length interval, which makes everyone's
  // spend 0 and hands "lt" the entire customer base.
  assert.deepEqual(await evaluate.matchingKeys({ match: "all", conditions: [{ field: "spentInLastDays", op: "gt", value: 100 }] } as never), []);
  assert.deepEqual(await evaluate.matchingKeys({ match: "all", conditions: [{ field: "spentInLastDays", op: "gt", days: 90 }] } as never), []);
});

test("the window is aggregated once, not once per customer", async () => {
  // A structural assertion, because the cost is invisible at test scale: the
  // compiled SQL must not correlate the spend subquery on m.customer_key.
  const { where } = evaluate.buildWhere(spent("gt", 300));
  assert.match(where, /GROUP BY/, "the window must be grouped");
  assert.doesNotMatch(
    where,
    /=\s*m\.customer_key\s+AND\s+o\.status/,
    "a per-customer correlation is what made this un-runnable on real data",
  );
});
