// src/lib/analytics/deepdive.ts
import { getClient } from "@/db";
import { defaultAnalyticsConfig as cfg, REFUND_EXVAT_SQL, netLineTotalSql } from "@/lib/analytics/config";
import { cohortMatrix } from "@/lib/analytics/chart-utils";
import { londonDayStart, londonDayAfter } from "@/lib/crm/time-sql";
import { cached } from "@/lib/cache";
import { isRecomputeRunning, foldedCk } from "@/lib/analytics/recompute";

const PAID = cfg.paidStatuses;

/** A period filter. When empty (no from/to) the deep-dive uses its reconciled
 * precomputed-table queries; when set, the period charts re-derive from raw
 * orders over the range. Cohort-retention and RFM are all-time by nature and
 * ignore this. */
export interface Win {
  from?: string;
  to?: string;
}
export function hasWin(w?: Win): boolean {
  return !!(w?.from || w?.to);
}
/** The two params behind the `$from`/`$to` placeholders in the windowed queries
 * below — LONDON-midnight instants (audit A2: bare `::date` promotion compared
 * against UTC midnight, clipping/leaking the first and last London hour of
 * every selected range). Each windowed query guards with `($n::timestamptz IS
 * NULL OR …)` so a one-sided range still works. `to` is inclusive on the picker
 * — londonDayAfter turns it into the exclusive next-midnight instant (DST-safe,
 * unlike `+ interval '1 day'`). */
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * Cache-key fragment for a deep-dive window.
 *
 * NOT `windowKey()` from cache.ts: that takes two REQUIRED Dates and calls
 * `.getTime()` on both, while a deep-dive window is two OPTIONAL day strings and
 * is routinely one-sided — so it would throw on the commonest case. Minute
 * bucketing would also be meaningless for a day-granular range.
 *
 * The day strings are re-validated here rather than trusted: these loaders are
 * exported and the page's own `safeDay` guard only covers its own call site, so
 * without this an arbitrary query-string value could land in a Redis key.
 * Keying on the raw calendar days is exact, because `winArgs` resolves them
 * deterministically via londonDayStart/londonDayAfter with no dependence on now().
 */
export function winKey(w?: Win): string {
  const d = (v?: string) => (v && DAY_RE.test(v) ? v : "");
  return `${d(w?.from)}_${d(w?.to)}`;
}

export function winArgs(w?: Win): [string | null, string | null] {
  return [
    londonDayStart(w?.from)?.toISOString() ?? null,
    londonDayAfter(w?.to)?.toISOString() ?? null,
  ];
}

export async function retentionCohorts(): Promise<{
  rows: { label: string; baseCount: number; cells: (number | null)[] }[];
  colLabels: string[];
}> {
  return cached("analytics:cohorts", 900, () => retentionCohortsUncached());
}

async function retentionCohortsUncached(): Promise<{
  rows: { label: string; baseCount: number; cells: (number | null)[] }[];
  colLabels: string[];
}> {
  const c = getClient();
  const { rows: base } = await c.query<{ cohort: string; n: number }>(
    `SELECT to_char(date_trunc('month', first_at AT TIME ZONE 'Europe/London'),'YYYY-MM') AS cohort, count(*)::int AS n FROM (
        SELECT ${foldedCk()} AS ck, min(date_created) AS first_at FROM woo_orders WHERE status = ANY($1) AND email_normalized IS NOT NULL GROUP BY 1
     ) f WHERE first_at >= date_trunc('month', now() AT TIME ZONE 'Europe/London') - interval '11 months' GROUP BY 1 ORDER BY 1`,
    [PAID],
  );
  const { rows: cells } = await c.query<{ cohort: string; period: number; value: number }>(
    `WITH firsts AS (SELECT ${foldedCk()} AS ck, min(date_created) AS first_at FROM woo_orders WHERE status = ANY($1) AND email_normalized IS NOT NULL GROUP BY 1)
     SELECT to_char(date_trunc('month', f.first_at AT TIME ZONE 'Europe/London'),'YYYY-MM') AS cohort,
            (extract(year from age(date_trunc('month', w.date_created AT TIME ZONE 'Europe/London'), date_trunc('month', f.first_at AT TIME ZONE 'Europe/London')))*12
             + extract(month from age(date_trunc('month', w.date_created AT TIME ZONE 'Europe/London'), date_trunc('month', f.first_at AT TIME ZONE 'Europe/London'))))::int AS period,
            count(distinct ${foldedCk("w.email_normalized")})::int AS value
       FROM woo_orders w JOIN firsts f ON f.ck = ${foldedCk("w.email_normalized")}
      WHERE w.status = ANY($1) AND f.first_at >= date_trunc('month', now() AT TIME ZONE 'Europe/London') - interval '11 months'
      GROUP BY 1,2`,
    [PAID],
  );
  const baseMap = Object.fromEntries(
    base.map((b) => [b.cohort, Number(b.n)]),
  );
  const matrix = cohortMatrix(
    cells.map((r) => ({ cohort: r.cohort, period: Number(r.period), value: Number(r.value) })),
    baseMap,
  );
  const maxPeriod = matrix.reduce((m, r) => Math.max(m, r.cells.length), 0);
  return {
    rows: matrix.map((r) => ({ label: r.cohort, baseCount: r.baseCount, cells: r.cells })),
    colLabels: Array.from({ length: maxPeriod }, (_, i) => `M${i}`),
  };
}

export async function acquisitionByMonth(w?: Win): Promise<{ x: string; y: number }[]> {
  return cached(`analytics:acquisition:${winKey(w)}`, 600, () => acquisitionByMonthUncached(w));
}

async function acquisitionByMonthUncached(w?: Win): Promise<{ x: string; y: number }[]> {
  const c = getClient();
  if (!hasWin(w)) {
    const { rows } = await c.query<{ x: string; y: number }>(
      `SELECT to_char(date_trunc('month', first_at AT TIME ZONE 'Europe/London'),'YYYY-MM') AS x, count(*)::int AS y FROM (
          SELECT ${foldedCk()} AS ck, min(date_created) AS first_at FROM woo_orders WHERE status = ANY($1) AND email_normalized IS NOT NULL GROUP BY 1
       ) f WHERE first_at >= date_trunc('month', now() AT TIME ZONE 'Europe/London') - interval '11 months' GROUP BY 1 ORDER BY 1`,
      [PAID],
    );
    return rows.map((r) => ({ x: r.x.slice(2), y: Number(r.y) }));
  }
  // Windowed: customers whose FIRST-ever paid order falls inside the range (the
  // first-order date is computed over all orders, then filtered to the window).
  const { rows } = await c.query<{ x: string; y: number }>(
    `SELECT to_char(date_trunc('month', first_at AT TIME ZONE 'Europe/London'),'YYYY-MM') AS x, count(*)::int AS y FROM (
        SELECT ${foldedCk()} AS ck, min(date_created) AS first_at FROM woo_orders WHERE status = ANY($1) AND email_normalized IS NOT NULL GROUP BY 1
     ) f
     WHERE ($2::timestamptz IS NULL OR first_at >= $2::timestamptz)
       AND ($3::timestamptz IS NULL OR first_at < $3::timestamptz)
     GROUP BY 1 ORDER BY 1`,
    [PAID, ...winArgs(w)],
  );
  return rows.map((r) => ({ x: r.x.slice(2), y: Number(r.y) }));
}

/**
 * Bin numeric values into `bins` equal-width buckets ENTIRELY in SQL — only the
 * bin counts come back, never one row per value, so an all-time histogram over a
 * large store stays cheap and can't blow up memory (or the old spread crash).
 * `valuesSql` selects a single float column `v`; labels mirror the old binValues.
 */
async function sqlHistogram(valuesSql: string, params: unknown[], bins = 8): Promise<{ label: string; count: number }[]> {
  const c = getClient();
  const { rows } = await c.query<{ bucket: number; lo: number; hi: number; c: number }>(
    `WITH vals AS (${valuesSql}),
          bounds AS (SELECT min(v)::float8 AS lo, max(v)::float8 AS hi FROM vals)
     SELECT CASE WHEN b.hi <= b.lo THEN 0
                 ELSE least(${bins - 1}, floor((vals.v - b.lo) / ((b.hi - b.lo) / ${bins}.0)))::int END AS bucket,
            b.lo AS lo, b.hi AS hi, count(*)::int AS c
       FROM vals CROSS JOIN bounds b
      GROUP BY 1, b.lo, b.hi
      ORDER BY 1`,
    params,
  );
  if (rows.length === 0) return [];
  const lo = Number(rows[0].lo);
  const hi = Number(rows[0].hi);
  if (hi <= lo) return [{ label: `${Math.round(lo)}`, count: rows.reduce((s, r) => s + Number(r.c), 0) }];
  const width = (hi - lo) / bins;
  const out = Array.from({ length: bins }, (_, i) => ({
    label: `${Math.round(lo + i * width)}–${Math.round(lo + (i + 1) * width)}`,
    count: 0,
  }));
  for (const r of rows) if (r.bucket >= 0 && r.bucket < bins) out[r.bucket].count = Number(r.c);
  return out;
}

export async function cadenceHistogram(w?: Win): Promise<{ label: string; count: number }[]> {
  return cached(`analytics:cadence:${winKey(w)}`, 900, () => cadenceHistogramUncached(w));
}

async function cadenceHistogramUncached(w?: Win): Promise<{ label: string; count: number }[]> {
  // Gap (days) between each paid order and that customer's previous paid order —
  // whole history, or only orders inside the range when a window is set.
  return sqlHistogram(
    `SELECT gap AS v FROM (
        SELECT date_created,
               extract(epoch from (date_created - lag(date_created)
                 over (partition by ${foldedCk()} order by date_created)))/86400.0 AS gap
          FROM woo_orders WHERE email_normalized IS NOT NULL AND status = ANY($1)
      ) ordered
      WHERE gap IS NOT NULL
        AND ($2::timestamptz IS NULL OR date_created >= $2::timestamptz)
        AND ($3::timestamptz IS NULL OR date_created < $3::timestamptz)`,
    [PAID, ...winArgs(w)],
  );
}

export async function aovHistogram(w?: Win): Promise<{ label: string; count: number }[]> {
  // Guarded: the all-time branch reads a table that recompute empties mid-run,
  // so caching during one would pin an EMPTY chart for the whole TTL — and the
  // post-recompute bust fires BEFORE anything repopulates it.
  if (await isRecomputeRunning()) return aovHistogramUncached(w);
  return cached(`analytics:aov:${winKey(w)}`, 900, () => aovHistogramUncached(w));
}

async function aovHistogramUncached(w?: Win): Promise<{ label: string; count: number }[]> {
  if (!hasWin(w)) {
    return sqlHistogram(`SELECT aov::float8 AS v FROM customer_metrics WHERE aov IS NOT NULL AND aov::numeric > 0`, []);
  }
  // Windowed: per-customer AOV over the range = ex-VAT line totals NET of
  // refunds / order count — the same basis as customer_metrics.aov, which the
  // all-time branch above reads directly.
  //
  // It used to sum line totals gross. Same chart, two bases: a customer with a
  // £400 order and a £96 ex-VAT refund binned at 304 all-time and at 400 the
  // moment you picked a date range covering that order — a 32% jump with no
  // data change, moving every bin bound with it. "Top customers", loaded by the
  // same page from the same window, already netted refunds, so the two panels
  // disagreed about the same customer.
  //
  // Folded through customer_aliases for the same reason: customer_metrics keys
  // on the surviving identity after a merge, so keying on raw email_normalized
  // here counted one merged customer as two — halving their AOV and adding a
  // phantom to the low bins.
  return sqlHistogram(
    `SELECT (sum(s)/count(*))::float8 AS v FROM (
        SELECT po.ck, po.id,
               GREATEST(coalesce(sum(i.total::numeric),0) - MAX(po.refund_exvat), 0) AS s
          FROM (SELECT id, ${foldedCk()} AS ck, ${REFUND_EXVAT_SQL} AS refund_exvat FROM woo_orders
                 WHERE email_normalized IS NOT NULL AND status = ANY($1)
                   AND ($2::timestamptz IS NULL OR date_created >= $2::timestamptz)
                   AND ($3::timestamptz IS NULL OR date_created < $3::timestamptz)) po
          LEFT JOIN woo_order_items i ON i.order_id = po.id
         GROUP BY po.ck, po.id
      ) spend
      GROUP BY ck HAVING sum(s) > 0`,
    [PAID, ...winArgs(w)],
  );
}

export async function productLeaderboard(limit: number, w?: Win): Promise<Record<string, string | number>[]> {
  // Guarded: the all-time branch reads a table that recompute empties mid-run,
  // so caching during one would pin an EMPTY chart for the whole TTL — and the
  // post-recompute bust fires BEFORE anything repopulates it.
  if (await isRecomputeRunning()) return productLeaderboardUncached(limit, w);
  return cached(`analytics:products:${limit}:${winKey(w)}`, 600, () => productLeaderboardUncached(limit, w));
}

async function productLeaderboardUncached(limit: number, w?: Win): Promise<Record<string, string | number>[]> {
  const c = getClient();
  if (!hasWin(w)) {
    const { rows } = await c.query<Record<string, string | number>>(
      `SELECT pr.name AS product, pr.units_sold::int AS units, pr.revenue::float8 AS revenue,
              CASE WHEN pr.buyers_count > 0 THEN round(100.0 * pr.repeat_buyers_count / pr.buyers_count)::int ELSE 0 END AS repeat,
              -- net_units, not units_sold: revenue here is NET of refunds, so a
              -- gross unit count on the other side of the subtraction understated
              -- every refunded product. A £1,000 line with £400 refunded at £6/unit
              -- read 0% instead of 40%. units_sold still shows what shipped.
              CASE WHEN pc.cost IS NOT NULL AND pr.revenue::numeric > 0
                   THEN round(100.0 * (pr.revenue::numeric - pc.cost::numeric * pr.net_units) / pr.revenue::numeric)::int END AS margin
         FROM product_replenishment pr LEFT JOIN product_cost pc ON pc.product_id = pr.product_id
        ORDER BY pr.revenue::numeric DESC LIMIT $1`,
      [limit],
    );
    return rows;
  }
  // Windowed: re-derive units / ex-VAT revenue / repeat-rate / margin from the
  // order line items in the range. Repeat = share of buyers who bought this
  // product in more than one order within the window.
  const { rows } = await c.query<Record<string, string | number>>(
    `WITH oi AS (
        -- NET of refunds, like the all-time branch it sits next to. This was raw
        -- i.total, so the same product on the same page reported £1,000 with a
        -- date range set and £600 without one, and only the second was right.
        SELECT i.product_id, i.name, i.quantity, ${netLineTotalSql()} AS total,
               i.quantity * COALESCE(${netLineTotalSql()} / NULLIF(i.total::numeric, 0), 1) AS net_qty,
               ${foldedCk("o.email_normalized")} AS ck, o.id AS order_id
          FROM woo_orders o JOIN woo_order_items i ON i.order_id = o.id
         WHERE o.status = ANY($1) AND i.product_id > 0 AND o.email_normalized IS NOT NULL
           AND ($3::timestamptz IS NULL OR o.date_created >= $3::timestamptz)
           AND ($4::timestamptz IS NULL OR o.date_created < $4::timestamptz)
      ),
      per_buyer AS (SELECT product_id, ck, count(distinct order_id) AS n FROM oi GROUP BY product_id, ck),
      rep AS (SELECT product_id, count(*)::int AS buyers, count(*) FILTER (WHERE n > 1)::int AS repeat_buyers FROM per_buyer GROUP BY product_id),
      agg AS (SELECT product_id, max(name) AS name, sum(quantity)::int AS units,
                     sum(net_qty::numeric) AS net_units, sum(total)::float8 AS revenue FROM oi GROUP BY product_id)
      SELECT a.name AS product, a.units, a.revenue,
             CASE WHEN rep.buyers > 0 THEN round(100.0 * rep.repeat_buyers / rep.buyers)::int ELSE 0 END AS repeat,
             CASE WHEN pc.cost IS NOT NULL AND a.revenue::numeric > 0
                  THEN round(100.0 * (a.revenue::numeric - pc.cost::numeric * a.net_units) / a.revenue::numeric)::int END AS margin
        FROM agg a
        LEFT JOIN rep ON rep.product_id = a.product_id
        LEFT JOIN product_cost pc ON pc.product_id = a.product_id
       ORDER BY a.revenue DESC LIMIT $2`,
    [PAID, limit, ...winArgs(w)],
  );
  return rows;
}

export async function brandPerformance(w?: Win): Promise<{ name: string; value: number }[]> {
  // Guarded: the all-time branch reads a table that recompute empties mid-run,
  // so caching during one would pin an EMPTY chart for the whole TTL — and the
  // post-recompute bust fires BEFORE anything repopulates it.
  if (await isRecomputeRunning()) return brandPerformanceUncached(w);
  return cached(`analytics:brands:${winKey(w)}`, 600, () => brandPerformanceUncached(w));
}

async function brandPerformanceUncached(w?: Win): Promise<{ name: string; value: number }[]> {
  const c = getClient();
  if (!hasWin(w)) {
    const { rows } = await c.query<{ name: string; value: number }>(
      `SELECT coalesce(nullif(brand,''),'—') AS name, sum(revenue::numeric)::float8 AS value
         FROM product_replenishment GROUP BY coalesce(nullif(brand,''),'—') ORDER BY 2 DESC LIMIT 10`,
      [],
    );
    return rows.map((r) => ({ name: r.name, value: Number(r.value) }));
  }
  // Windowed: ex-VAT revenue by brand from the order line items in the range;
  // brand comes from woo_products (product_replenishment's source too).
  const { rows } = await c.query<{ name: string; value: number }>(
    // NET, like the all-time branch above it, which reads the netted rollup.
    // Raw i.total made the same brand read higher with a date range set than
    // without one — on a chart whose two halves are meant to be the same figure.
    //
    // The netting is projected in a CTE and summed OUTSIDE it. netLineTotalSql()
    // pro-rates the order's refund across its lines with
    // SUM(i.total) OVER (PARTITION BY o.id) — a window function, which Postgres
    // refuses inside an aggregate ("aggregate function calls cannot contain
    // window function calls"). Written as sum(netLineTotalSql()) this query does
    // not plan AT ALL, so /analytics threw for every date range, not just for
    // refunded rows. Every other netted query here already had the CTE shape;
    // this one didn't, and no test executed it.
    `WITH lines AS (
       SELECT coalesce(nullif(p.brand,''),'—') AS name, ${netLineTotalSql()} AS net
         FROM woo_orders o
         JOIN woo_order_items i ON i.order_id = o.id
         LEFT JOIN woo_products p ON p.id = i.product_id
        WHERE o.status = ANY($1) AND i.product_id > 0 AND o.email_normalized IS NOT NULL
          AND ($2::timestamptz IS NULL OR o.date_created >= $2::timestamptz)
          AND ($3::timestamptz IS NULL OR o.date_created < $3::timestamptz)
     )
     SELECT name, sum(net)::float8 AS value FROM lines GROUP BY name ORDER BY 2 DESC LIMIT 10`,
    [PAID, ...winArgs(w)],
  );
  return rows.map((r) => ({ name: r.name, value: Number(r.value) }));
}

export async function profitabilityTotals(w?: Win): Promise<{ discounts: number; refunds: number; net: number }> {
  return cached(`analytics:profit:${winKey(w)}`, 300, () => profitabilityTotalsUncached(w));
}

async function profitabilityTotalsUncached(w?: Win): Promise<{ discounts: number; refunds: number; net: number }> {
  const c = getClient();
  // Gross/discounts: paid orders CREATED in the window (inc-VAT, matching the
  // Overview revenue basis). Refunds: refunds ISSUED in the window — attributed
  // by refunded_at (falling back to the order date for rows synced before that
  // column was populated) and INCLUDING fully-refunded orders, which flip to
  // status 'refunded' and used to vanish from every refund figure while also
  // retroactively rewriting the gross of the month they were placed in. This
  // answers the question the card actually asks: "how much did we refund this
  // period?"
  const { rows } = await c.query<{ refunds: number; refunds_for_net: number; gross: number; discounts: number }>(
    `SELECT coalesce(sum(total::numeric) FILTER (
              WHERE status = ANY($1)
                AND ($2::timestamptz IS NULL OR date_created >= $2::timestamptz)
                AND ($3::timestamptz IS NULL OR date_created < $3::timestamptz)
            ), 0)::float8 AS gross,
            coalesce(sum(discount_total::numeric) FILTER (
              WHERE status = ANY($1)
                AND ($2::timestamptz IS NULL OR date_created >= $2::timestamptz)
                AND ($3::timestamptz IS NULL OR date_created < $3::timestamptz)
            ), 0)::float8 AS discounts,
            coalesce(sum(refunded_total::numeric) FILTER (
              WHERE (status = ANY($1) OR status = 'refunded')
                AND refunded_total IS NOT NULL
                AND ($2::timestamptz IS NULL OR coalesce(refunded_at, date_created) >= $2::timestamptz)
                AND ($3::timestamptz IS NULL OR coalesce(refunded_at, date_created) < $3::timestamptz)
            ), 0)::float8 AS refunds,
            coalesce(sum(refunded_total::numeric) FILTER (
              WHERE status = ANY($1)
                AND refunded_total IS NOT NULL
                AND ($2::timestamptz IS NULL OR coalesce(refunded_at, date_created) >= $2::timestamptz)
                AND ($3::timestamptz IS NULL OR coalesce(refunded_at, date_created) < $3::timestamptz)
            ), 0)::float8 AS refunds_for_net
       FROM woo_orders`,
    [PAID, ...winArgs(w)],
  );
  const r = rows[0];
  // NET subtracts only refunds on orders whose SALE is counted in gross (status
  // in PAID). A fully-refunded order flips to status 'refunded', so its sale was
  // never in gross — subtracting its refund too (as the `refunds` card total
  // does) would double-count it and push net negative by the order's full value.
  // The `refunds` card still reports ALL refunds ("how much did we refund?");
  // only `net` uses the paid-only refund sum.
  return {
    discounts: Number(r.discounts),
    refunds: Number(r.refunds),
    net: Number(r.gross) - Number(r.refunds_for_net),
  };
}

export async function topCustomers(limit: number, w?: Win): Promise<Record<string, string | number>[]> {
  // Guarded: the all-time branch reads a table that recompute empties mid-run,
  // so caching during one would pin an EMPTY chart for the whole TTL — and the
  // post-recompute bust fires BEFORE anything repopulates it.
  if (await isRecomputeRunning()) return topCustomersUncached(limit, w);
  return cached(`analytics:topcustomers:${limit}:${winKey(w)}`, 600, () => topCustomersUncached(limit, w));
}

async function topCustomersUncached(limit: number, w?: Win): Promise<Record<string, string | number>[]> {
  const c = getClient();
  if (!hasWin(w)) {
    // The ORDER BY carried a redundant ::numeric cast AND a NULLS LAST, and
    // between them they made this sort the entire customer table on every
    // /analytics load. total_spent is ALREADY numeric(14,4), but Postgres does
    // not elide the cast — it survives as a function call, and no plain column
    // index can match it. And the column is NOT NULL DEFAULT 0, so NULLS LAST is
    // a no-op that the existing ascending btree still cannot satisfy when read
    // backwards (backwards yields DESC NULLS FIRST). Plain `total_spent DESC` is
    // served straight from that index. See the invariant test in deepdive.test.ts.
    const { rows } = await c.query<Record<string, string | number>>(
      `SELECT coalesce(nullif(trim(coalesce(first_name,'')||' '||coalesce(last_name,'')),''), email, customer_key) AS customer,
              total_spent::float8 AS spend, paid_orders_count::int AS orders
         FROM customer_metrics ORDER BY total_spent DESC LIMIT $1`,
      [limit],
    );
    return rows;
  }
  // Windowed: ex-VAT spend (sum of line-item totals) and paid-order count per
  // customer over the range; display name from customer_metrics.
  const { rows } = await c.query<Record<string, string | number>>(
    `WITH po AS (
        -- Folded through customer_aliases like customer_metrics and the all-time
        -- branch: on the raw key a merged customer's orders split across their
        -- old and new email, so their windowed spend was halved and they could
        -- appear twice in the same list.
        SELECT id, ${foldedCk()} AS ck, ${REFUND_EXVAT_SQL} AS refund_exvat FROM woo_orders
         WHERE email_normalized IS NOT NULL AND status = ANY($1)
           AND ($3::timestamptz IS NULL OR date_created >= $3::timestamptz)
           AND ($4::timestamptz IS NULL OR date_created < $4::timestamptz)
      ),
      spend AS (
        -- NET of refunds, like customer_metrics.total_spent and the all-time
        -- version of this same list. Gross line-item spend here meant a refunded
        -- order still counted in full: a customer who returned everything could
        -- rank in Top customers for a window, while their profile and the
        -- all-time list showed the money back out.
        SELECT po.ck, po.id,
               GREATEST(coalesce(sum(i.total::numeric),0) - MAX(po.refund_exvat), 0) AS s
          FROM po LEFT JOIN woo_order_items i ON i.order_id = po.id GROUP BY po.ck, po.id
      )
      SELECT coalesce(nullif(trim(coalesce(m.first_name,'')||' '||coalesce(m.last_name,'')),''), m.email, sp.ck) AS customer,
             sum(sp.s)::float8 AS spend, count(*)::int AS orders
        FROM spend sp LEFT JOIN customer_metrics m ON m.customer_key = sp.ck
       GROUP BY sp.ck, m.first_name, m.last_name, m.email
       ORDER BY 2 DESC LIMIT $2`,
    [PAID, limit, ...winArgs(w)],
  );
  return rows;
}

export async function regionBreakdown(w?: Win): Promise<{ name: string; value: number }[]> {
  // Guarded: the all-time branch reads a table that recompute empties mid-run,
  // so caching during one would pin an EMPTY chart for the whole TTL — and the
  // post-recompute bust fires BEFORE anything repopulates it.
  if (await isRecomputeRunning()) return regionBreakdownUncached(w);
  return cached(`analytics:regions:${winKey(w)}`, 900, () => regionBreakdownUncached(w));
}

async function regionBreakdownUncached(w?: Win): Promise<{ name: string; value: number }[]> {
  const c = getClient();
  if (!hasWin(w)) {
    // Count only contacts that are actual customers — customer_contact also holds
    // billing rows for people whose orders were all cancelled/refunded (not
    // customers), which otherwise inflate a chart titled "Customers by region".
    const { rows } = await c.query<{ name: string; value: number }>(
      `SELECT coalesce(nullif(cc.country,''),'—') AS name, count(*)::int AS value
         FROM customer_contact cc
         JOIN customer_metrics m ON m.customer_key = cc.customer_key
        GROUP BY coalesce(nullif(cc.country,''),'—') ORDER BY 2 DESC LIMIT 12`,
      [],
    );
    return rows.map((r) => ({ name: r.name, value: Number(r.value) }));
  }
  // Windowed: distinct customers who placed a paid order in the range, by
  // country (from customer_contact billing).
  const { rows } = await c.query<{ name: string; value: number }>(
    `WITH buyers AS (
        SELECT DISTINCT ${foldedCk()} AS ck FROM woo_orders
         WHERE email_normalized IS NOT NULL AND status = ANY($1)
           AND ($2::timestamptz IS NULL OR date_created >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR date_created < $3::timestamptz)
      )
      SELECT coalesce(nullif(cc.country,''),'—') AS name, count(distinct b.ck)::int AS value
        FROM buyers b JOIN customer_contact cc ON cc.customer_key = b.ck
       GROUP BY 1 ORDER BY 2 DESC LIMIT 12`,
    [PAID, ...winArgs(w)],
  );
  return rows.map((r) => ({ name: r.name, value: Number(r.value) }));
}

export async function rfmGrid(): Promise<{
  rows: { label: string; cells: (number | null)[] }[];
  colLabels: string[];
}> {
  // Guarded: the all-time branch reads a table that recompute empties mid-run,
  // so caching during one would pin an EMPTY chart for the whole TTL — and the
  // post-recompute bust fires BEFORE anything repopulates it.
  if (await isRecomputeRunning()) return rfmGridUncached();
  return cached("analytics:rfm", 900, () => rfmGridUncached());
}

async function rfmGridUncached(): Promise<{
  rows: { label: string; cells: (number | null)[] }[];
  colLabels: string[];
}> {
  const c = getClient();
  const { rows } = await c.query<{ r: number; f: number; n: number }>(
    `SELECT r_score::int AS r, f_score::int AS f, count(*)::int AS n
       FROM customer_metrics WHERE r_score IS NOT NULL AND f_score IS NOT NULL GROUP BY 1,2`,
    [],
  );
  const data = rows.map((d) => ({ r: Number(d.r), f: Number(d.f), n: Number(d.n) }));
  const maxN = Math.max(...data.map((d) => d.n), 1);
  const grid = [5, 4, 3, 2, 1].map((r) => ({
    label: `R${r}`,
    cells: [1, 2, 3, 4, 5].map((f) => {
      const cell = data.find((d) => d.r === r && d.f === f);
      return cell ? cell.n / maxN : null;
    }),
  }));
  return { rows: grid, colLabels: ["F1", "F2", "F3", "F4", "F5"] };
}
