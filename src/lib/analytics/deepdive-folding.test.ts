import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * ONE PERSON IS ONE PERSON, EVEN AFTER A MERGE.
 *
 * When two contacts are merged, `customer_aliases` records old_key → new_key and
 * every derived figure resolves through it. It has to, because the WooCommerce
 * mirror keeps importing the merged-away customer's orders under their OLD email
 * forever — the merge lives here, not in the shop. So a query that groups on raw
 * `email_normalized` sees one human being as two.
 *
 * Deep Dive did that in seven places while two of its own queries folded
 * correctly and carried comments explaining exactly why folding is necessary.
 * The consequences were each subtly different, which is what made it survive:
 *
 *   acquisition   one person counted as TWO new customers, in two different
 *                 months — the second "acquisition" being the day they were
 *                 merged, not a new customer at all
 *   retention     their cohort is split, and orders placed under the surviving
 *                 key never count toward the old key's cohort, so repeat rate
 *                 is understated for every month containing a merge
 *   order gaps    the gap BETWEEN their old-key and new-key orders is invisible,
 *                 so a loyal customer reads as two one-time buyers
 *   product       repeat-purchase rate undercounts anyone who bought the same
 *                 product before and after a merge
 *   region        counted twice, AND joined to customer_contact on the old key,
 *                 which may no longer exist — so they can vanish entirely
 *
 * The last one is worth noting: the same missing fold both DOUBLE-counts and
 * DROPS the same customer, in different panels on the same page.
 */

let deepdive: typeof import("./deepdive");
let getClient: typeof import("@/db").getClient;

/** One human being whose orders arrive under two emails, merged into one. */
async function seedMergedCustomer(): Promise<void> {
  const c = getClient();
  // Two orders under the OLD email, two under the surviving one.
  const orders: [number, string, string][] = [
    [101, "old@example.com", "2026-01-10"],
    [102, "old@example.com", "2026-02-10"],
    [103, "new@example.com", "2026-03-10"],
    [104, "new@example.com", "2026-04-10"],
  ];
  for (const [id, email, date] of orders) {
    await c.query(
      `INSERT INTO woo_orders (id, status, total, date_created, email_normalized)
       VALUES ($1, 'completed', 100, $2::timestamptz, $3)`,
      [id, `${date}T12:00:00Z`, email],
    );
    await c.query(
      `INSERT INTO woo_order_items (id, order_id, product_id, name, quantity, total)
       VALUES ($1, $2, 7, 'Widget', 1, 100)`,
      [id * 10, id],
    );
  }
  // The merge itself.
  await c.query(`INSERT INTO customer_aliases (old_key, new_key) VALUES ('old@example.com', 'new@example.com')`);
  await c.query(
    `INSERT INTO customer_contact (customer_key, country) VALUES ('new@example.com', 'GB')
       ON CONFLICT (customer_key) DO UPDATE SET country = 'GB'`,
  );
}

before(async () => {
  await installTestDb();
  ({ getClient } = await import("@/db"));
  deepdive = await import("./deepdive");
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("ACQUISITION: a merged customer is one new customer, not two", async () => {
  await seedMergedCustomer();
  const rows = await deepdive.acquisitionByMonth();
  const total = rows.reduce((a, r) => a + r.y, 0);
  assert.equal(total, 1, `one human being was acquired once, got ${total} across ${rows.length} month(s)`);
});

test("REGION: a merged customer is counted once, and is not lost", async () => {
  // WINDOWED branch specifically. The all-time branch reads customer_metrics,
  // which is already built on the folded key and was never affected — a detail
  // worth stating, because the two branches of the same chart had different
  // correctness and only one needed changing.
  //
  // This is the panel that had both failures at once: the raw key double-counts,
  // AND it joins customer_contact on a key that may no longer exist after a
  // merge, which drops the customer entirely. One fold fixes both.
  await seedMergedCustomer();
  const rows = await deepdive.regionBreakdown({ from: "2026-01-01", to: "2026-12-31" });
  const gb = rows.find((r) => r.name === "GB");
  assert.ok(gb, "the customer must appear at all — the old key has no contact row");
  assert.equal(gb.value, 1, "…and exactly once");
});

test("ORDER GAPS: the gap across the merge is visible, so a loyal customer is not two one-timers", async () => {
  // Four orders a month apart is three gaps. Unfolded, the old key yields one gap
  // and the new key one, and the ~28 days BETWEEN them — the most interesting one
  // — disappears.
  await seedMergedCustomer();
  const bins = await deepdive.cadenceHistogram();
  const counted = bins.reduce((a, b) => a + b.count, 0);
  assert.equal(counted, 3, `expected three gaps between four orders, got ${counted}`);
});

test("a shop with no merges is completely unaffected", async () => {
  // The other half of the contract. Folding must be a no-op when there is
  // nothing to fold, or it would quietly move every number in a normal shop.
  const c = getClient();
  for (const [id, email, date] of [
    [201, "a@example.com", "2026-01-10"],
    [202, "b@example.com", "2026-02-10"],
  ] as [number, string, string][]) {
    await c.query(
      `INSERT INTO woo_orders (id, status, total, date_created, email_normalized)
       VALUES ($1, 'completed', 100, $2::timestamptz, $3)`,
      [id, `${date}T12:00:00Z`, email],
    );
  }
  const total = (await deepdive.acquisitionByMonth()).reduce((a, r) => a + r.y, 0);
  assert.equal(total, 2, "two different people are still two people");
});

test("RETENTION: the merged customer is ONE cohort member who came back", async () => {
  // retentionCohortsUncached holds three of the eleven folds and NOTHING
  // exercised them. Un-folding all three produces none of the six SQL spellings
  // the scan below looks for, so the class check is blind here too — this is the
  // only thing that would notice.
  //
  // Four orders, Jan/Feb under the old email and Mar/Apr under the new one, one
  // person. Folded: a single January cohort member who ordered again. Unfolded:
  // two cohort members (January and March), each looking like a one-time buyer,
  // so repeat rate reads 0% instead of 100% for every month containing a merge.
  await seedMergedCustomer();
  const cohorts = await deepdive.retentionCohorts();
  const withPeople = cohorts.rows.filter((r) => r.baseCount > 0);

  assert.equal(
    withPeople.length,
    1,
    `one person is one cohort, got ${withPeople.length}: ${JSON.stringify(withPeople)}`,
  );
  assert.equal(withPeople[0].baseCount, 1, "one person, not two");
  assert.ok(
    withPeople[0].label.startsWith("2026-01"),
    `the cohort is their FIRST order, not the merge — got ${withPeople[0].label}`,
  );
  // M0 is the cohort month itself; a later month with a return is the point —
  // unfolded, the March orders belong to a second cohort and this row is a
  // one-time buyer.
  assert.ok(
    withPeople[0].cells.slice(1).some((v) => (v ?? 0) > 0),
    `their later orders must count toward their own cohort — cells ${JSON.stringify(withPeople[0].cells)}`,
  );
});

test("TOP CUSTOMERS: one person appears once, with everything they spent", async () => {
  // topCustomersUncached holds the eleventh fold, also untested. Unfolded, the
  // best customer in the shop is split into two mediocre ones — and the panel is
  // literally a ranking, so the split pushes them down it or off it entirely.
  await seedMergedCustomer();
  // The WINDOWED branch — that is where the fold lives. The all-time branch
  // reads customer_metrics, which the recompute has already folded.
  const rows = await deepdive.topCustomers(10, { from: "2026-01-01", to: "2026-12-31" });

  assert.equal(rows.length, 1, `one person is one row, got ${rows.length}: ${JSON.stringify(rows)}`);
  assert.equal(Number(rows[0].orders), 4, "all four orders, across both addresses");
  assert.equal(Math.round(Number(rows[0].spend)), 400, "and everything they spent");
});

test("every per-customer grouping in Deep Dive folds through customer_aliases", () => {
  // The class, mechanically. The review named four queries; the file held seven,
  // beside two that already folded and carried comments saying why. A scan is
  // the only way this stays true as queries are added.
  const src = readFileSync(join(process.cwd(), "src/lib/analytics/deepdive.ts"), "utf8").replace(/^\s*\/\/.*$/gm, "");

  const offenders: string[] = [];
  const patterns: [RegExp, string][] = [
    [/GROUP BY email_normalized/g, "grouped on the raw key"],
    [/count\(distinct \w+\.email_normalized\)/g, "counted distinct raw keys"],
    [/partition by email_normalized/g, "windowed over the raw key"],
    [/DISTINCT email_normalized AS ck/g, "took the raw key as the customer key"],
    [/\w+\.email_normalized = \w+\.email_normalized/g, "joined two raw keys"],
    [/^\s*\w+\.email_normalized AS ck,/gm, "aliased the raw key as the customer key"],
  ];
  for (const [re, what] of patterns) {
    for (const m of src.matchAll(re)) offenders.push(`${what}: ${m[0].trim()}`);
  }
  assert.deepEqual(
    offenders,
    [],
    "these treat one merged customer as two people:\n  " + offenders.join("\n  "),
  );

  // EXACT, not a lower bound.
  //
  // The patterns above are keyed to SQL SPELLING, and a fold can be removed
  // without producing any of those six spellings: un-folding all eleven sites by
  // hand and re-running this scan caught only four. So the offender list is not
  // the backstop here — this count is, and `>= 8` against a real 11 let three
  // folds be deleted in silence. An equality has to be updated in the same diff
  // that changes the code, which is the whole point.
  //
  // If you are here because this failed: a fold was added or removed. Confirm
  // which, then move the number.
  const folds = [...src.matchAll(/foldedCk\(/g)];
  assert.equal(
    folds.length,
    11,
    `Deep Dive has ${folds.length} folded groupings, not 11 — if that is deliberate, say so here`,
  );
});
