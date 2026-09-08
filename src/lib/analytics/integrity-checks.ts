/**
 * The data-integrity checks behind Settings -> Data integrity.
 *
 * Lives here, not in the route, so it can be RUN by a test. The route is
 * admin-gated and `guardRole` needs a request scope, which meant the only way to
 * verify these checks was to read them — and reading them is precisely how eight
 * of them came to report PASS on a database whose analytics tables had just been
 * emptied. The route keeps the auth gate and the summary; this file answers the
 * question.
 */
import { getClient } from "@/db";
// Imported, not restated: this check exists to catch total_spent drifting from
// its definition, so it has to track the definition rather than a copy of it.
import { REFUND_EXVAT_SQL } from "@/lib/analytics/config";
// Same reason. customer_metrics is built with merged identities folded through
// customer_aliases; a check that compares it against RAW email_normalized is
// comparing two different populations and fails forever — see checks 1 and 12.
import { foldedCk } from "@/lib/analytics/recompute";

export interface IntegrityCheck {
  name: string;
  ok: boolean;
  detail: unknown;
}

const PAID = "'completed','processing'";

export async function runIntegrityChecks(): Promise<IntegrityCheck[]> {
  const c = getClient();
  const q = async <T = Record<string, unknown>>(sql: string): Promise<T> =>
    (await c.query<T>(sql)).rows[0] as T;
  const all = async <T = Record<string, unknown>>(sql: string): Promise<T[]> =>
    (await c.query<T>(sql)).rows;

  const checks: { name: string; ok: boolean; detail: unknown }[] = [];
  const add = (name: string, ok: boolean, detail: unknown) => checks.push({ name, ok, detail });

  /**
   * A "count the violations" check: `n` rows broke the rule, out of `scanned`
   * rows that the rule could apply to at all.
   *
   * `scanned > 0` IS THE CHECK. `count(*) WHERE <broken>` returns 0 on a healthy
   * database and 0 on an empty one, and those are the two states this panel
   * exists to tell apart. A recompute that died between its TRUNCATE and its
   * refills leaves the derived tables empty — and eight checks here reported
   * PASS on exactly that, so an operator whose customer base had just been
   * wiped read "9 passed, 6 failed" and concluded a few numbers had drifted.
   *
   * `scanned` is the population the predicate applies to, not the table size:
   * for a label check it counts rows that HAVE a label. So "the label pass never
   * wrote anything" fails here instead of passing with zero violations, which is
   * the same absence-reads-as-health shape in its other direction.
   */
  const addViolations = (name: string, r: { n: number; scanned: number }, detail: unknown = r) =>
    checks.push({ name, ok: r.scanned > 0 && r.n === 0, detail });
  const numClose = (a: number, b: number, tol = 1) => Math.abs(a - b) <= tol;

  // customer_metrics holds THREE kinds of row: paid buyers rebuilt from Woo
  // orders (source='woo', paid_orders_count>0), plus manually-created contacts
  // (source='manual') and imported subscribers (source='subscriber') that survive
  // recompute with NO order history — so their RFM/lifecycle/cohort fields are
  // legitimately null. The order-derived invariants below therefore scope to
  // BUYERS (paid_orders_count>0); a non-buyer contact must never make them fail.
  const BUYER = "paid_orders_count > 0";

  // 1. Buyer count = distinct emails with a paid order
  //
  // Counted over FOLDED keys, because customer_metrics is built over folded keys.
  // Merging two duplicate contacts leaves both addresses in woo_orders forever
  // (the Woo mirror re-imports the loser's orders under the old email on every
  // sync — that is exactly what customer_aliases exists to re-attribute), so a
  // raw count of email_normalized was permanently one higher per merge. Any store
  // that had ever merged a duplicate showed a standing FAIL here — the same
  // "worse than no check" disease as #3, from a different cause.
  {
    const r = await q<{ cm: number; expected: number }>(
      `SELECT (SELECT count(*)::int FROM customer_metrics WHERE ${BUYER}) cm,
              (SELECT count(DISTINCT ${foldedCk()})::int FROM woo_orders
                 WHERE status IN (${PAID}) AND email_normalized IS NOT NULL) expected`,
    );
    add("paid buyers = distinct paid-order emails", r.cm === r.expected, r);
  }

  // 2. Every paid order attributed exactly once (cancelled/refunded excluded)
  {
    const r = await q<{ cm: number; expected: number }>(
      `SELECT (SELECT coalesce(sum(paid_orders_count),0)::int FROM customer_metrics) cm,
              (SELECT count(*)::int FROM woo_orders WHERE status IN (${PAID}) AND email_normalized IS NOT NULL) expected`,
    );
    add("sum(paid_orders_count) = count(paid orders)", r.cm === r.expected, r);
  }

  // 3. Total spend (ex-VAT, NET of partial refunds) reconciles to the orders
  //
  // The expected side must subtract refunds, because the column it checks does.
  // total_spent has netted ex-VAT refunds since v0.5.158 ("a £500 order with
  // £400 refunded is £100 of spend", recompute.ts) — but this check went on
  // comparing it to GROSS line totals with a £1 tolerance. On any store with a
  // partial refund on a still-completed order the two can never agree, so the
  // panel showed a permanent FAIL. That is worse than no check: a standing red
  // is indistinguishable from a real future drift in the same number.
  //
  // Per ORDER, not per row: REFUND_EXVAT_SQL derives from woo_orders columns, so
  // summing it alongside a line-item join would multiply it by the line count.
  {
    const r = await q<{ cm: string; expected: string }>(
      `WITH po AS (
          SELECT o.id, ${REFUND_EXVAT_SQL} AS refund_exvat FROM woo_orders o
           WHERE o.status IN (${PAID}) AND o.email_normalized IS NOT NULL
        ),
        per_order AS (
          SELECT GREATEST(coalesce(sum(i.total::numeric),0) - MAX(po.refund_exvat), 0) AS net
            FROM po LEFT JOIN woo_order_items i ON i.order_id = po.id GROUP BY po.id
        )
        SELECT (SELECT round(coalesce(sum(total_spent::numeric),0),2) FROM customer_metrics) cm,
               (SELECT round(coalesce(sum(net),0),2) FROM per_order) expected`,
    );
    add("total_spent = Σ line-item totals net of refunds (ex-VAT)", numClose(Number(r.cm), Number(r.expected), 1), r);
  }

  // 4. AOV = total_spent / paid_orders (no violations)
  {
    const r = await q<{ n: number; scanned: number }>(
      `SELECT count(*) FILTER (WHERE abs(aov::numeric - total_spent::numeric/paid_orders_count) > 0.02)::int n,
              count(*)::int scanned
         FROM customer_metrics WHERE paid_orders_count>0 AND aov IS NOT NULL`,
    );
    addViolations("AOV = spend / orders (violations)", r);
  }

  // 5. RFM quintile balance (R and M should be ~equal fifths; F is lumpy due to ties)
  {
    const r = await all<{ s: number; n: number }>(
      `SELECT r_score s, count(*)::int n FROM customer_metrics
        WHERE r_score IS NOT NULL GROUP BY r_score ORDER BY r_score`,
    );
    const ns = r.map((x) => x.n);
    const balanced = r.length === 5 && Math.max(...ns) / Math.min(...ns) < 1.25;
    add("RFM recency quintiles balanced (1–5)", balanced, r);
  }

  // 6. No negative recency
  {
    const r = await q<{ n: number; scanned: number }>(
      `SELECT count(*) FILTER (WHERE recency_days < 0)::int n, count(*)::int scanned
         FROM customer_metrics WHERE recency_days IS NOT NULL`,
    );
    addViolations("no negative recency", r);
  }

  // 7. predicted_next_order = last_order + median interval
  {
    // `missing` is reported separately because the violation predicate requires
    // predicted_next_order_at IS NOT NULL — so it FILTERS AWAY the rows that
    // represent "no prediction was written at all", which is the interesting
    // failure. Counting them makes that visible instead of all-clear.
    const r = await q<{ n: number; scanned: number; missing: number }>(
      `SELECT count(*) FILTER (
                WHERE predicted_next_order_at IS NOT NULL
                  AND abs(extract(epoch FROM (predicted_next_order_at - last_order_at))/86400.0
                          - median_interpurchase_days::numeric) > 1.5)::int n,
              count(*) FILTER (WHERE predicted_next_order_at IS NOT NULL)::int scanned,
              count(*) FILTER (WHERE predicted_next_order_at IS NULL)::int missing
         FROM customer_metrics
        WHERE median_interpurchase_days IS NOT NULL AND last_order_at IS NOT NULL`,
    );
    addViolations("predicted next order = last + median (violations)", r);
  }

  // 8. reorder_status matches days_until_due thresholds
  {
    const r = await q<{ n: number; scanned: number }>(
      `SELECT count(*) FILTER (WHERE
         (reorder_status='overdue'  AND (days_until_due IS NULL OR days_until_due > 0)) OR
         (reorder_status='due_soon' AND (days_until_due IS NULL OR days_until_due <= 0 OR days_until_due > 7)) OR
         (reorder_status='coming_up'AND (days_until_due IS NULL OR days_until_due <= 7 OR days_until_due > 14)) OR
         (reorder_status='not_yet'  AND (days_until_due IS NULL OR days_until_due <= 14)) OR
         (reorder_status='unknown'  AND days_until_due IS NOT NULL))::int n,
         count(*)::int scanned
         FROM customer_metrics WHERE reorder_status IS NOT NULL`,
    );
    addViolations("reorder_status consistent with days_until_due", r);
  }

  // 9. Frequency band matches paid order count
  {
    const r = await q<{ n: number; scanned: number }>(
      `SELECT count(*) FILTER (WHERE
         (frequency_band='one_time'     AND paid_orders_count <> 1) OR
         (frequency_band='occasional'   AND paid_orders_count NOT BETWEEN 2 AND 3) OR
         (frequency_band='regular'      AND paid_orders_count NOT BETWEEN 4 AND 8) OR
         (frequency_band='frequent_vip' AND paid_orders_count < 9))::int n,
         count(*)::int scanned
         FROM customer_metrics WHERE frequency_band IS NOT NULL`,
    );
    addViolations("frequency band matches order count", r);
  }

  // 10. Lifecycle (excluding the New override) matches recency thresholds
  {
    const r = await q<{ n: number; scanned: number }>(
      `SELECT count(*) FILTER (WHERE
         (lifecycle_stage='Active'  AND NOT (recency_days <= 90)) OR
         (lifecycle_stage='At-Risk' AND NOT (recency_days > 90 AND recency_days <= 180)) OR
         (lifecycle_stage='Lapsed'  AND NOT (recency_days > 180 AND recency_days <= 365)) OR
         (lifecycle_stage='Churned' AND NOT (recency_days > 365 OR recency_days IS NULL)))::int n,
         count(*)::int scanned
         FROM customer_metrics WHERE lifecycle_stage IS NOT NULL AND lifecycle_stage <> 'New'`,
    );
    addViolations("lifecycle stage matches recency thresholds", r);
  }

  // 11. Dedup: a product can't be bought in more orders than the customer placed
  {
    // LEFT join, deliberately. times_purchased > orders_count is a GROUP BY
    // identity — times_purchased counts distinct paid orders containing that
    // product, which cannot exceed the customer's order count — so as an INNER
    // join this could never fail on any database that has ever existed. The
    // inner join also silently DROPPED the rows worth finding: product stats for
    // a customer_key with no metrics row, which is precisely the residue a
    // half-finished rebuild leaves. Those orphans are now the check.
    const r = await q<{ n: number; scanned: number; orphans: number }>(
      `SELECT count(*) FILTER (WHERE cm.customer_key IS NULL OR cps.times_purchased > cm.orders_count)::int n,
              count(*)::int scanned,
              count(*) FILTER (WHERE cm.customer_key IS NULL)::int orphans
         FROM customer_product_stats cps
         LEFT JOIN customer_metrics cm ON cm.customer_key=cps.customer_key`,
    );
    addViolations("per-product purchases ≤ customer's orders (dedup)", r);
  }

  // 12. Top product's buyer count reconciles to raw
  //
  // Folded for the same reason as #1: buyers_count is computed over merged keys.
  // This one fails only when both halves of a merged pair bought the TOP product
  // — which on a store's best seller is close to certain once any merge exists,
  // and reads as an intermittent rather than a permanent fault, which is worse.
  {
    const r = await q<{ pid: number; cm: number; expected: number }>(
      `WITH top AS (SELECT product_id FROM product_replenishment ORDER BY buyers_count DESC LIMIT 1)
       SELECT (SELECT product_id FROM top) pid,
              (SELECT buyers_count FROM product_replenishment WHERE product_id=(SELECT product_id FROM top)) cm,
              (SELECT count(DISTINCT ${foldedCk("o.email_normalized")})::int FROM woo_order_items i JOIN woo_orders o ON o.id=i.order_id
                 WHERE i.product_id=(SELECT product_id FROM top) AND o.status IN (${PAID}) AND o.email_normalized IS NOT NULL) expected`,
    );
    add("top product buyers = distinct raw buyers", r.cm === r.expected, r);
  }

  // 13. Cohort sizes sum to customer count; repeat counts monotonic & ≤ size
  {
    // Both sides are DERIVED tables, so in steady state this is an identity —
    // its value is catching a PARTIAL rebuild where one was refilled and the
    // other wasn't. That is exactly the case it used to pass on: with
    // cohort_retention truncated, `cm` and `expected` were both 0 and 0 === 0.
    // The row count is what makes the comparison mean anything.
    const r = await q<{ cm: number; expected: number; bad: number; scanned: number }>(
      `SELECT (SELECT coalesce(sum(cohort_size),0)::int FROM cohort_retention) cm,
              (SELECT count(*)::int FROM customer_metrics WHERE ${BUYER}) expected,
              (SELECT count(*)::int FROM cohort_retention) scanned,
              (SELECT count(*)::int FROM cohort_retention
                 WHERE repeat30>repeat60 OR repeat60>repeat90 OR repeat90>repeat180 OR repeat180>cohort_size) bad`,
    );
    add("cohort sizes sum to customers + repeats monotonic", r.scanned > 0 && r.cm === r.expected && r.bad === 0, r);
  }

  // 14. Every segment's cached count equals the rows it actually materialised
  {
    const r = await q<Record<string, number>>(
      // EVERY segment, not three slugs picked by hand.
      //
      // This named 'freq-one-time', 'rfm-champions' and 'replenish-overdue' and
      // compared each cached count with its rows. Two ways to be useless:
      //
      //  - DELETE one of them (any sales seat can, from /segments) and its
      //    subquery returns NULL while the sibling count(*) returns 0. NULL !== 0,
      //    so the check goes red for ever on a perfectly healthy store — the same
      //    permanent-alarm failure that killed checks #1, #3 and #12 above.
      //  - Materialise nothing at all and every pair is 0 === 0, so "segmentation
      //    has never run" reports GREEN. Absence read as health, again.
      //
      // Comparing all segments removes the hardcoding, and `checked` gives it a
      // population floor so an empty table cannot pass by having nothing to fail.
      `SELECT
         count(*)::int AS checked,
         count(*) FILTER (
           WHERE COALESCE(s.member_count, -1) <> (
             SELECT count(*)::int FROM segment_members sm WHERE sm.segment_id = s.id
           )
         )::int AS mismatched,
         COALESCE(SUM(s.member_count), 0)::int AS total_members
       FROM segments s`,
    );
    // COMPARES LIKE WITH LIKE. This used to check the stored `member_count`
    // against a LIVE re-evaluation of the criteria over customer_metrics — two
    // things that are only equal in the instant after a materialize. Any order
    // landing afterwards moves a customer between bands and the check goes red,
    // so on a healthy store it read "FAIL, 412 vs 380" most of the day.
    //
    // The invariant that IS always true, and is the one worth guarding, is that
    // a segment's cached count matches the rows it actually materialised.
    // Whether that materialisation is STALE is a different question, and one the
    // data-freshness watchdog answers directly rather than by inference.
    //
    // COALESCE(member_count, -1) is belt-and-braces: the column is NOT NULL
    // today, so this cannot fire — it is here so that relaxing the constraint
    // later reads as a fault rather than silently comparing NULL and passing.
    const ok = r.checked > 0 && r.mismatched === 0 && r.total_members > 0;
    add("segment counts match their materialised rows", ok, r);
  }

  // 15. No null computed fields — for BUYERS. Non-buyer contacts (manual /
  // subscriber) have no orders to compute RFM/lifecycle from, so their nulls
  // are expected and must not fail this check.
  {
    const r = await q<{ buyers: number; null_spend: number; null_rfm: number; null_life: number }>(
      `SELECT (SELECT count(*)::int FROM customer_metrics WHERE ${BUYER}) buyers,
              (SELECT count(*)::int FROM customer_metrics WHERE ${BUYER} AND total_spent IS NULL) null_spend,
              (SELECT count(*)::int FROM customer_metrics WHERE ${BUYER} AND rfm_score IS NULL) null_rfm,
              (SELECT count(*)::int FROM customer_metrics WHERE ${BUYER} AND lifecycle_stage IS NULL) null_life`,
    );
    // The floor is the point. "No buyer has a null score" is trivially true of a
    // table with no buyers in it — so this check PASSED on the one state it most
    // needed to catch: a recompute that deleted customer_metrics and then failed
    // before rebuilding it, i.e. every customer gone. A coverage check that
    // provides no coverage is the same disease as a scan whose regex matches
    // nothing and reports all-clear.
    add(
      "no null computed fields (buyers)",
      r.buyers > 0 && r.null_spend === 0 && r.null_rfm === 0 && r.null_life === 0,
      r,
    );
  }

  return checks;
}
