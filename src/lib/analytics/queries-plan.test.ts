import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * EVERY ANALYTICS READ QUERY MUST ACTUALLY RUN.
 *
 * v0.5.254 shipped a brand chart written as `sum(netLineTotalSql())`.
 * netLineTotalSql() pro-rates an order's refund across its lines with
 * `SUM(i.total) OVER (PARTITION BY o.id)` — a window function — and Postgres
 * refuses a window function inside an aggregate. The query therefore did not
 * PLAN, so /analytics threw for every date range: not a wrong number, a blank
 * page. The all-time branch reads a rollup table, so the failure only appeared
 * once a range was selected.
 *
 * It got through a green gate because every guard over these queries reads the
 * SOURCE. net-product-revenue.test.ts greps for `netLineTotalSql` and was
 * satisfied — the string was right there, in a query that could never execute.
 * A grep cannot tell a correct query from an unparseable one, and this module is
 * ~1,000 lines of hand-written SQL behind `cached()`, none of which the type
 * checker sees.
 *
 * So: execute all of it. Both branches — the all-time branch and the windowed
 * branch are different SQL, and it was the windowed one that broke.
 *
 * The list below is checked against the module's actual exports, so a new
 * analytics query fails this test until someone says how to call it. That is
 * deliberate: hand-maintained lists of "things to check" have gone stale three
 * times in this codebase, and each time the un-listed member was the bug.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let deepdive: typeof import("./deepdive");
let recompute: typeof import("./recompute");

before(async () => {
  ({ pg } = await installTestDb());
  deepdive = await import("./deepdive");
  recompute = await import("./recompute");
});
after(teardownTestDb);
beforeEach(resetTestDb);

/** A range that contains the seeded order, so the windowed branch returns rows. */
const WIN = { from: "2026-01-01", to: "2026-12-31" };

/**
 * How to call each exported query. `windowed: false` means it takes no window
 * (whole-history only) — those are run once.
 */
const CALLS: Record<string, { args: unknown[]; windowed: boolean }> = {
  retentionCohorts: { args: [], windowed: false },
  rfmBandGrid: { args: [], windowed: false },
  acquisitionByMonth: { args: [], windowed: true },
  cadenceHistogram: { args: [], windowed: true },
  aovHistogram: { args: [], windowed: true },
  brandPerformance: { args: [], windowed: true },
  profitabilityTotals: { args: [], windowed: true },
  regionBreakdown: { args: [], windowed: true },
  productLeaderboard: { args: [10], windowed: true },
  topCustomers: { args: [10], windowed: true },
};

/** Pure helpers — no SQL, nothing to execute. */
const NOT_QUERIES = new Set(["hasWin", "winKey", "winArgs"]);

async function seed() {
  // One refunded order, so the refund proration inside netLineTotalSql() is
  // actually exercised rather than short-circuiting on refunded_total = 0.
  await pg.query(
    `INSERT INTO woo_orders (id, status, total, refunded_total, total_tax, date_created, email_normalized, shipping)
     VALUES (1, 'completed', 1000, 400, 0, '2026-03-01T12:00:00Z', 'ada@example.com',
             '{"city":"Exeter","state":"Devon","postcode":"EX1 1AA","country":"GB"}'::jsonb)`,
  );
  await pg.query(
    `INSERT INTO woo_order_items (id, order_id, product_id, name, quantity, total)
     VALUES (10, 1, 7, 'Widget', 100, 1000)`,
  );
  await pg.query(`INSERT INTO woo_products (id, name, status, brand) VALUES (7, 'Widget', 'publish', 'Acme')`);
  await pg.query(`INSERT INTO product_cost (product_id, cost) VALUES (7, 6)`);
  await recompute.runRecompute();
}

test("every exported Deep Dive query executes — all-time AND windowed", async () => {
  await seed();
  const failures: string[] = [];

  for (const [name, how] of Object.entries(CALLS)) {
    const fn = (deepdive as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[name];
    try {
      await fn(...how.args);
    } catch (err) {
      failures.push(`${name}() [all-time] — ${(err as Error).message}`);
    }
    if (!how.windowed) continue;
    try {
      await fn(...how.args, WIN);
    } catch (err) {
      // The one that shipped broken. A window is not an edge case: the page
      // sends one whenever anybody touches the date picker.
      failures.push(`${name}(…, win) [windowed] — ${(err as Error).message}`);
    }
  }

  assert.deepEqual(failures, [], `analytics queries that do not run:\n  ${failures.join("\n  ")}`);
});

test("the call list covers every query this module exports", () => {
  // The floor that makes the test above non-vacuous. Without it, deleting an
  // entry from CALLS silently stops checking that query — which is exactly how
  // the brand chart came to have no execution coverage at all.
  const exported = Object.entries(deepdive as unknown as Record<string, unknown>)
    .filter(([name, v]) => typeof v === "function" && !NOT_QUERIES.has(name))
    .map(([name]) => name);

  const uncovered = exported.filter((n) => !CALLS[n]);
  assert.deepEqual(
    uncovered,
    [],
    `new analytics queries with no execution coverage — add them to CALLS:\n  ${uncovered.join("\n  ")}`,
  );

  const stale = Object.keys(CALLS).filter((n) => !exported.includes(n));
  assert.deepEqual(stale, [], `CALLS names queries that no longer exist: ${stale.join(", ")}`);

  assert.ok(exported.length >= 10, `expected to find the Deep Dive queries (10 today), found ${exported.length}`);
});

test("the windowed brand chart nets refunds and agrees with all-time", async () => {
  // The correctness half. Fixing the crash by dropping the netting would make
  // this test the thing that notices.
  await seed();
  const allTime = await deepdive.brandPerformance();
  const windowed = await deepdive.brandPerformance(WIN);
  assert.equal(allTime[0]?.name, "Acme");
  assert.equal(Math.round(allTime[0]?.value ?? 0), 600, "all-time reads the netted rollup");
  assert.equal(
    Math.round(windowed[0]?.value ?? 0),
    600,
    "a date range covering everything must give the same figure, not the £1,000 gross one",
  );
});
