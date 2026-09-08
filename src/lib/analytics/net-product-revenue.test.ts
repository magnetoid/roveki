import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { netLineTotalSql } from "./config";

/**
 * PRODUCT REVENUE WAS GROSS WHILE CUSTOMER SPEND WAS NET.
 *
 * The same order produced two different numbers depending on which screen you
 * were looking at. A £500 order refunded £400 showed **£100** against that
 * customer and **£500** against the products inside it — so a line that got
 * refunded repeatedly could sit at the top of "best sellers" precisely because
 * of the refunds. Replenishment revenue, category revenue and the per-customer
 * product table were all gross; every customer-level figure beside them was net.
 *
 * Woo records refunds at ORDER level, so there is no exact per-line answer. The
 * treatment here is to pro-rate by each line's share of the order's line total —
 * which is the same basis the order-level figures already use, and which means
 * the per-product numbers now SUM to the customer number instead of contradicting
 * it. That reconciliation is what the first test asserts, because two figures
 * that disagree are worse than either being slightly arbitrary.
 *
 * Executed against real Postgres, not inspected: the SQL is where the bug was.
 */

let getClient: typeof import("@/db").getClient;

/** One order with two product lines, plus a refund, exactly as Woo stores it. */
async function seedOrder(opts: {
  id: number;
  lines: { productId: number; total: number }[];
  total: number;
  tax?: number;
  refunded?: number | null;
}): Promise<void> {
  await getClient().query(
    `INSERT INTO woo_orders (id, status, total, total_tax, refunded_total, date_created, email_normalized)
     VALUES ($1, 'completed', $2, $3, $4, now(), 'buyer@example.com')`,
    [opts.id, opts.total, opts.tax ?? 0, opts.refunded ?? null],
  );
  for (const [n, l] of opts.lines.entries()) {
    await getClient().query(
      `INSERT INTO woo_order_items (id, order_id, product_id, name, quantity, total)
       VALUES ($1, $2, $3, $4, 1, $5)`,
      [opts.id * 100 + n, opts.id, l.productId, `P${l.productId}`, l.total],
    );
  }
}

/** Run the net-line expression over the seeded rows. */
async function netTotals(orderId: number): Promise<Record<number, number>> {
  const { rows } = await getClient().query<{ product_id: number; net: string }>(
    `SELECT i.product_id, (${netLineTotalSql()})::numeric(12,2)::text AS net
       FROM woo_order_items i JOIN woo_orders o ON o.id = i.order_id
      WHERE o.id = $1 AND i.product_id > 0
      ORDER BY i.product_id`,
    [orderId],
  );
  return Object.fromEntries(rows.map((r) => [Number(r.product_id), Number(r.net)]));
}

before(async () => {
  await installTestDb();
  ({ getClient } = await import("@/db"));
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("THE BUG: a mostly-refunded order no longer counts its full value as product revenue", async () => {
  // £500 order (no VAT for clarity), £400 refunded, split evenly over two lines.
  await seedOrder({ id: 1, total: 500, refunded: 400, lines: [{ productId: 10, total: 250 }, { productId: 11, total: 250 }] });
  const net = await netTotals(1);
  assert.equal(net[10], 50, "half the £100 that was actually kept");
  assert.equal(net[11], 50);
  assert.equal(net[10] + net[11], 100, "…and it reconciles to the customer's £100, which was never in doubt");
});

test("the refund follows the money — a big line absorbs more of it than a small one", async () => {
  // Pro-rating by share is the whole treatment; an even split would misattribute.
  await seedOrder({ id: 2, total: 100, refunded: 50, lines: [{ productId: 10, total: 80 }, { productId: 11, total: 20 }] });
  const net = await netTotals(2);
  assert.equal(net[10], 40, "80% of the order, so it wears 80% of the refund");
  assert.equal(net[11], 10);
});

test("an unrefunded order is completely untouched", async () => {
  // The other half of the contract: this must not quietly move numbers that were
  // already right, which is every order in a healthy shop.
  await seedOrder({ id: 3, total: 300, refunded: null, lines: [{ productId: 10, total: 200 }, { productId: 11, total: 100 }] });
  const net = await netTotals(3);
  assert.equal(net[10], 200);
  assert.equal(net[11], 100);

  // An explicit zero refund is the same as none.
  await seedOrder({ id: 4, total: 50, refunded: 0, lines: [{ productId: 10, total: 50 }] });
  assert.equal((await netTotals(4))[10], 50);
});

test("VAT is converted, not assumed — the refund is inc-VAT, the line totals are not", async () => {
  // Subtracting an inc-VAT refund straight off ex-VAT line totals over-penalises
  // every refund by the VAT rate. £120 inc £20 VAT, fully refunded: the ex-VAT
  // portion is £100, which is exactly the line total, so net is zero.
  await seedOrder({ id: 5, total: 120, tax: 20, refunded: 120, lines: [{ productId: 10, total: 100 }] });
  assert.equal((await netTotals(5))[10], 0, "a full refund nets to zero, not to minus twenty");
});

test("a refund larger than the tracked lines floors at zero, never negative", async () => {
  // Fees and shipping are refundable but are not product lines, so a refund can
  // legitimately exceed what is being attributed. Negative product revenue would
  // silently subtract from other periods in any SUM.
  await seedOrder({ id: 6, total: 200, refunded: 200, lines: [{ productId: 10, total: 50 }] });
  assert.equal((await netTotals(6))[10], 0);
});

test("an order whose lines sum to zero does not divide by zero", async () => {
  // A 100%-discounted order. Without NULLIF the whole expression is NULL, and a
  // NULL total silently drops the row out of every SUM.
  await seedOrder({ id: 7, total: 0, refunded: 0, lines: [{ productId: 10, total: 0 }] });
  const net = await netTotals(7);
  assert.equal(net[10], 0, "zero, not NULL — a NULL would vanish from revenue totals");
});

test("every stored product/category revenue figure is built from the shared expression", () => {
  // The class, checked mechanically. The review named three screens; the tree
  // held three separate INSERTs summing raw line totals, and fixing only the ones
  // someone happened to name is how this survived. A floor keeps the scan honest.
  const src = readFileSync(join(process.cwd(), "src/lib/analytics/recompute.ts"), "utf8");
  const grossJoins = [...src.matchAll(/i\.quantity,\s*i\.total\b/g)];
  assert.deepEqual(
    grossJoins.map((m) => src.slice(Math.max(0, m.index - 90), m.index + 20).split("\n").pop()),
    [],
    "a line-item total is being carried through raw — it must go through netLineTotalSql()",
  );
  const netUses = [...src.matchAll(/netLineTotalSql\(\)/g)];
  assert.ok(netUses.length >= 3, `expected the three revenue rollups to use it, found ${netUses.length}`);
});

test("every other line-item sum is accounted for — still-gross or netted elsewhere", () => {
  // Honesty about scope, in code rather than in a commit message nobody re-reads.
  //
  // KEYED PER SUM, NOT PER FILE. The detection was made per-sum once already;
  // the EXEMPTIONS stayed per-file, which is a hole of exactly the same shape.
  // "crm/customer-profile.ts" was excused with a reason describing one query —
  // "totalExVat is one order's own total" — and that single entry silenced two
  // unrelated sums in the same file, one of which was the "Most profitable"
  // panel summing raw line totals while the Products table above it was net.
  // The key is now the text of the sum itself, so a query that changes loses
  // its exemption and has to be re-justified.
  const ACCOUNTED_FOR: Record<string, string> = {
    // Correct as they stand, for reasons that are not "it uses netLineTotalSql".
    "segments/evaluate.ts — SUM(i.total::numeric), 0) AS items_total":
      "CORRECT: the inner lateral is the order's line total; the OUTER sum nets it — SUM(GREATEST(items_total - refundExVat, 0)) — which is the right basis for a spend segment. Verified by reading, not inherited: the netting sits ~700 chars away, further than this scan's window, so it looks gross from here.",
    'crm/customer-profile.ts — SUM(i.total) FROM woo_order_items i WHERE i.order_id = o.id), 0) AS "totalExVat"':
      "CORRECT: one order's own total, shown beside that order's own refundedTotal column; not a revenue rollup",
    "analytics/predictions/log.ts — SUM(i.total::numeric) AS line_total":
      "CORRECT: this is the lateral giving ONE order's line total; the enclosing sum nets it — SUM(GREATEST(line_total - refundExVatSql('o'), 0)) — which is the identical shape baseMetricsSql uses for total_spent. That matters more than usual here: the figure being graded is predicted_clv, which is derived from aov = total_spent / paid_orders_count, so the actual MUST be on the same basis as the forecast or the error is measuring the basis mismatch rather than the model. Netting per line via netLineTotalSql() would be a DIFFERENT (and here wrong) number.",
  };
  const LIB = join(process.cwd(), "src/lib");
  const walk = (d: string, out: string[] = []): string[] => {
    for (const e of readdirSync(d)) {
      if (e.startsWith(".")) continue;
      const f = join(d, e);
      if (statSync(f).isDirectory()) walk(f, out);
      else if (/\.tsx?$/.test(e) && !/\.test\./.test(e)) out.push(f);
    }
    return out;
  };

  let scanned = 0;
  const found: string[] = [];
  for (const file of walk(LIB)) {
    const s = readFileSync(file, "utf8");
    if (!/woo_order_items/.test(s)) continue;
    const rel = file.replace(`${process.cwd()}/src/lib/`, "");
    for (const m of s.matchAll(/SUM\((?:i|oi)\.total[^\n]*/gi)) {
      scanned += 1;
      // TWO netting forms are legitimate and a sum is only gross if it has
      // NEITHER:
      //   per-line   netLineTotalSql()  — pro-rates the refund across the lines,
      //              which is what a PRODUCT rollup needs
      //   per-order  SUM(i.total) - refund_exvat — the right basis for an
      //              ORDER's own value, already accepted for segments/evaluate.ts
      // Requiring only the first flagged five correct order-level queries.
      const NETTED = /netLineTotalSql|refund_exvat|REFUND_EXVAT_SQL/;
      if (NETTED.test(s.slice(Math.max(0, m.index - 400), m.index + 400))) continue;
      // The key: file + the sum's own text, trimmed. Stable while the query is,
      // and deliberately NOT stable across a rewrite.
      found.push(`${rel} — ${m[0].trim().replace(/,$/, "")}`);
    }
  }

  // A scan finding nothing passes while checking nothing. Both floors matter:
  // `scanned` proves the matcher still sees line-item sums at all, `found`
  // proves the netting check still discriminates.
  assert.ok(scanned >= 8, `the scan must not go blind — matched ${scanned} line-item sums`);

  const unexplained = found.filter((f) => !Object.keys(ACCOUNTED_FOR).some((k) => f.startsWith(k)));
  assert.deepEqual(
    unexplained,
    [],
    "a gross product-revenue sum with no entry in ACCOUNTED_FOR. Use netLineTotalSql(), or add it with a reason:\n  " +
      unexplained.join("\n  "),
  );

  // The other direction, and the one that bit twice today: an entry naming a
  // query that is no longer gross reads as a KNOWN ISSUE, and the next person
  // either "fixes" correct code or trusts a wrong number. deepdive.ts sat here
  // after it was fixed; insights-ai.ts sat here describing a "top-products list"
  // this file has never contained.
  const stale = Object.keys(ACCOUNTED_FOR).filter((k) => !found.some((f) => f.startsWith(k)));
  assert.deepEqual(stale, [], `ACCOUNTED_FOR names sums that are no longer gross — delete them:\n  ${stale.join("\n  ")}`);
});
