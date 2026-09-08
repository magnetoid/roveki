import { eq } from "drizzle-orm";
import { getDb, getClient } from "@/db";
import { syncRuns } from "@/db/schema";
import { tryAcquireLock, releaseLock, isLockHeld } from "@/lib/db-lock";
import { isWooSyncRunning } from "@/lib/woo/sync";
import { bustCache } from "@/lib/cache";
import { defaultAnalyticsConfig, REFUND_EXVAT_SQL, netLineTotalSql, type AnalyticsConfig } from "./config";
import {
  rfmSegmentFromScores,
  lifecycleStage,
  frequencyBand,
  predictNextOrder,
  daysUntilDue,
  reorderStatus,
  reorderConfidence,
  baseHealth,
  survivalProbability,
  churnRiskScore,
  predictedClv,
} from "./scoring";

export interface RecomputeResult {
  runId: number;
  status: "success" | "error" | "skipped";
  durationMs: number;
  counts: Record<string, number>;
  error?: string;
}

// Cross-instance recompute mutex. TTL is generous vs. the few-seconds runtime so
// a crashed holder self-heals quickly without ever letting two recomputes overlap.
export const RECOMPUTE_LOCK = "recompute";
export const RECOMPUTE_LOCK_TTL_S = 900; // 15 minutes

/**
 * Segment materialization's own mutex — deliberately NOT the recompute lock.
 *
 * v0.5.227 had materializeAll take RECOMPUTE_LOCK so the two couldn't overlap.
 * That worked, but it made `isRecomputeRunning()` report true for the whole
 * materialize pass, when nothing was being rebuilt at all — and that predicate
 * is a real gate elsewhere, not just a cache hint: campaigns/store.ts refuses to
 * freeze a campaign audience while it is true. So launching a campaign during a
 * routine segment pass started failing with "Customer data is being refreshed",
 * at exactly the moment the data was complete and freezing was safest.
 *
 * Two keys instead. Mutual exclusion is preserved by each side checking the
 * other — the same shape runRecompute already uses for isWooSyncRunning — while
 * `isRecomputeRunning()` goes back to meaning what its callers think it means:
 * customer_metrics is mid-rebuild.
 */
export const MATERIALIZE_LOCK = "materialize";

/** Is segment materialization running? Recompute waits rather than interleaving. */
export async function isMaterializeRunning(): Promise<boolean> {
  return isLockHeld(MATERIALIZE_LOCK, RECOMPUTE_LOCK_TTL_S);
}

/** Is a recompute rebuilding customer_metrics RIGHT NOW? The rebuild is a
 * DELETE + INSERT with no transaction (neon-http), so anything that derives
 * from customer_metrics during that window — live segment evaluation, freezing
 * a campaign audience — reads a near-empty base. Those callers check this and
 * fall back to the snapshot / refuse until it's done. */
export async function isRecomputeRunning(): Promise<boolean> {
  return isLockHeld(RECOMPUTE_LOCK, RECOMPUTE_LOCK_TTL_S);
}

function paidList(cfg: AnalyticsConfig): string {
  return cfg.paidStatuses.map((s) => `'${s.replace(/[^a-z0-9_-]/gi, "")}'`).join(", ");
}

/* ------------------------------- SQL steps ------------------------------- */

// Spend is ex-VAT: sum of line-item totals per order. Cadence uses order events.
/**
 * A tie-aware, deterministic 1–5 quintile for one RFM dimension.
 *
 * NOT `NTILE(5)`, which was the original bug here. NTILE is positional: it fills
 * equal-sized buckets and splits PEERS across them. With (say) 7k of 10k customers
 * on exactly 1 paid order, those identical customers were handed f_score 1/2/3/4 by
 * nothing but row order — and as the ORDER BY carries no tiebreaker that order is
 * unspecified, so a customer's score (and their RFM segment, health band, segment
 * membership and Omnisend push) could flip on every recompute with zero data change.
 *
 * PERCENT_RANK gives every peer the SAME value by definition → equal customers always
 * score equally, deterministically. It also anchors a peer group at the BOTTOM of its
 * range, which is the semantics RFM wants: when most of the base has exactly 1 order,
 * those one-time buyers are the LEAST frequent and must score 1. (CUME_DIST is equally
 * tie-safe but anchors at the TOP — it would score those same one-time buyers 4.)
 *
 * Buckets are consequently no longer forced to 20% each. That is correct: identical
 * customers cannot be ranked against one another.
 *
 * `orderBy` is a trusted internal column expression — never user input.
 */
export function quintileSql(orderBy: string): string {
  return `LEAST(5, GREATEST(1, FLOOR(PERCENT_RANK() OVER (ORDER BY ${orderBy}) * 5)::int + 1))`;
}


/**
 * Merged-identities fold: an order whose (normalized) billing email was merged
 * away counts under the SURVIVING customer key. This is what makes a merge
 * persist across Woo re-syncs — the mirror keeps re-importing the duplicate's
 * orders under the old email forever, and this seam re-attributes them on
 * every rebuild. Implemented as a correlated lookup (customer_aliases is tiny
 * and PK'd on old_key) rather than a JOIN so each embedding CTE keeps
 * woo_orders as its only FROM relation — REFUND_EXVAT_SQL depends on
 * unqualified column references staying unambiguous.
 */
export function foldedCk(col = "email_normalized"): string {
  return `COALESCE((SELECT a.new_key FROM customer_aliases a WHERE a.old_key = ${col}), ${col})`;
}

export function baseMetricsSql(paid: string): string {
  return `
INSERT INTO customer_metrics (
  customer_key, email, first_name, last_name, woo_customer_id,
  orders_count, paid_orders_count, total_spent, aov,
  first_order_at, last_order_at, recency_days, frequency365, tenure_days,
  avg_interpurchase_days, median_interpurchase_days, cohort_month,
  r_score, f_score, m_score, rfm_score, computed_at
)
WITH paid_orders AS (
  SELECT id, ${foldedCk()} AS ck, date_created, first_name, last_name, email, customer_id,
    ${REFUND_EXVAT_SQL} AS refund_exvat
  FROM woo_orders WHERE email_normalized IS NOT NULL AND status IN (${paid})
),
order_spend AS (
  -- Net of partial refunds: a £500 order with £400 refunded is £100 of spend,
  -- not £500 — otherwise total_spent/aov/clv and the m_score keep scoring the
  -- customer on money that went back. (Fully-refunded orders drop out via
  -- status; GREATEST floors rounding artefacts at zero.)
  SELECT po.id, po.ck, po.date_created,
    GREATEST(COALESCE(SUM(i.total::numeric), 0) - po.refund_exvat, 0) AS order_total_exvat
  FROM paid_orders po LEFT JOIN woo_order_items i ON i.order_id = po.id
  GROUP BY po.id, po.ck, po.date_created, po.refund_exvat
),
allcounts AS (
  SELECT ${foldedCk()} AS ck, COUNT(*)::int AS orders_all
  FROM woo_orders WHERE email_normalized IS NOT NULL GROUP BY 1
),
base AS (
  SELECT ck,
    COUNT(*)::int AS paid_orders_count,
    SUM(order_total_exvat) AS total_spent,
    MIN(date_created) AS first_order_at,
    MAX(date_created) AS last_order_at,
    COUNT(*) FILTER (WHERE date_created >= now() - interval '365 days')::int AS frequency365
  FROM order_spend GROUP BY ck
),
gaps AS (
  SELECT ck, AVG(gap) AS avg_gap, PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY gap) AS med_gap
  FROM (
    SELECT ck, EXTRACT(EPOCH FROM (date_created - LAG(date_created)
      OVER (PARTITION BY ck ORDER BY date_created)))/86400.0 AS gap
    FROM paid_orders
  ) g WHERE gap IS NOT NULL GROUP BY ck
),
names AS (
  SELECT DISTINCT ON (ck) ck, first_name, last_name, email, customer_id
  FROM paid_orders ORDER BY ck, date_created DESC
),
merged AS (
  SELECT b.ck, n.email, n.first_name, n.last_name, NULLIF(n.customer_id, 0) AS woo_customer_id,
    COALESCE(a.orders_all, b.paid_orders_count) AS orders_count,
    b.paid_orders_count, b.total_spent,
    CASE WHEN b.paid_orders_count > 0 THEN b.total_spent / b.paid_orders_count ELSE 0 END AS aov,
    b.first_order_at, b.last_order_at,
    EXTRACT(EPOCH FROM (now() - b.last_order_at))/86400.0 AS recency_days,
    b.frequency365,
    EXTRACT(EPOCH FROM (now() - b.first_order_at))/86400.0 AS tenure_days,
    g.avg_gap, g.med_gap, to_char(b.first_order_at AT TIME ZONE 'Europe/London', 'YYYY-MM') AS cohort_month
  FROM base b
  LEFT JOIN gaps g ON g.ck = b.ck
  LEFT JOIN names n ON n.ck = b.ck
  LEFT JOIN allcounts a ON a.ck = b.ck
),
scored AS (
  SELECT *,
    ${quintileSql("recency_days DESC")} AS r_score,
    ${quintileSql("paid_orders_count ASC")} AS f_score,
    ${quintileSql("total_spent ASC")} AS m_score
  FROM merged
)
SELECT ck, email, first_name, last_name, woo_customer_id,
  orders_count, paid_orders_count, total_spent, aov,
  first_order_at, last_order_at, round(recency_days)::int, frequency365, round(tenure_days)::int,
  round(avg_gap::numeric, 2), round(med_gap::numeric, 2), cohort_month,
  r_score, f_score, m_score, (r_score::text || f_score::text || m_score::text), now()
FROM scored;`;
}

/**
 * Safety net (2026-07-25 audit, P2): a contact with deliberate CRM work must
 * never lose its customer_metrics spine. The destructive rebuild above DELETEs
 * every `source='woo'` row and only re-inserts CURRENT paid buyers, so a
 * manual/subscriber contact whose source was clobbered to 'woo' by a past
 * purchase (since refunded) would be deleted and never rebuilt — silently
 * orphaning its notes/tasks/deals/profile/tags, which are keyed by customer_key.
 *
 * After the rebuild, re-create a minimal 'manual' spine (zeroed money via column
 * defaults) for any customer_key still referenced by a CRM-work table but now
 * missing a metrics row. This recovers both future refund-demotions AND rows
 * already damaged under older code. It never resurrects a merged-away identity
 * (its work is folded into the surviving key via customer_aliases), and a
 * genuine woo non-buyer with no CRM work stays dropped. Idempotent
 * (ON CONFLICT DO NOTHING). email = customer_key because the key IS the
 * normalized email; org/project columns take their defaults like baseMetricsSql.
 */
function crmSpineSafetyNetSql(): string {
  return `
INSERT INTO customer_metrics (customer_key, source, email, computed_at)
SELECT s.ck, 'manual', s.ck, now()
FROM (
  SELECT customer_key AS ck FROM customer_profile
  UNION SELECT customer_key FROM customer_contact
  UNION SELECT customer_key FROM customer_ownership
  UNION SELECT customer_key FROM customer_ai_summary
  UNION SELECT customer_key FROM notes WHERE customer_key IS NOT NULL
  UNION SELECT customer_key FROM tasks WHERE customer_key IS NOT NULL
  UNION SELECT customer_key FROM deals WHERE customer_key IS NOT NULL
  UNION SELECT customer_key FROM complaints
  UNION SELECT customer_key FROM customer_tags
  UNION SELECT customer_key FROM documents
  UNION SELECT customer_key FROM customer_samples
  UNION SELECT customer_key FROM customer_training
) s
WHERE s.ck IS NOT NULL AND btrim(s.ck) <> ''
  AND NOT EXISTS (SELECT 1 FROM customer_metrics m WHERE m.customer_key = s.ck)
  AND NOT EXISTS (SELECT 1 FROM customer_aliases a WHERE a.old_key = s.ck)
ON CONFLICT (customer_key) DO NOTHING;`;
}

/**
 * The ck-scoped slice of `baseMetricsSql`: recompute ONE customer's ABSOLUTE
 * metric columns (spend/AOV/order counts/first+last order/recency/tenure/cadence/
 * cohort) from their own paid orders and UPDATE their existing row. Same CTE math
 * as the global rebuild — folded through `customer_aliases` so a merged identity
 * updates the surviving row — so the instant value equals what the next global
 * recompute lands on. `$1` = the customer_key (normalized email).
 *
 * It deliberately does NOT set r/f/m (`rScore`/`fScore`/`mScore`/`rfmScore`) nor
 * anything the label pass derives from them (segment/lifecycle/health/predicted
 * CLV/churn): those are GLOBAL quintiles (`PERCENT_RANK() OVER` the whole base)
 * and are meaningless for one customer in isolation — the coalesced global
 * recompute reconciles them. `clv` follows `total_spent` (it is a copy of it).
 */
function refreshCustomerMetricSql(paid: string): string {
  return `
WITH tck AS (
  SELECT ${foldedCk("$1")} AS ck
),
paid_orders AS (
  SELECT id, date_created, ${REFUND_EXVAT_SQL} AS refund_exvat
  FROM woo_orders
  WHERE email_normalized IS NOT NULL AND status IN (${paid})
    AND ${foldedCk()} = (SELECT ck FROM tck)
),
order_spend AS (
  SELECT po.id, po.date_created,
    GREATEST(COALESCE(SUM(i.total::numeric), 0) - po.refund_exvat, 0) AS order_total_exvat
  FROM paid_orders po LEFT JOIN woo_order_items i ON i.order_id = po.id
  GROUP BY po.id, po.date_created, po.refund_exvat
),
allcounts AS (
  SELECT COUNT(*)::int AS orders_all
  FROM woo_orders
  WHERE email_normalized IS NOT NULL AND ${foldedCk()} = (SELECT ck FROM tck)
),
base AS (
  SELECT
    COUNT(*)::int AS paid_orders_count,
    SUM(order_total_exvat) AS total_spent,
    MIN(date_created) AS first_order_at,
    MAX(date_created) AS last_order_at,
    COUNT(*) FILTER (WHERE date_created >= now() - interval '365 days')::int AS frequency365
  FROM order_spend
),
gaps AS (
  SELECT AVG(gap) AS avg_gap, PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY gap) AS med_gap
  FROM (
    SELECT EXTRACT(EPOCH FROM (date_created - LAG(date_created)
      OVER (ORDER BY date_created)))/86400.0 AS gap
    FROM paid_orders
  ) g WHERE gap IS NOT NULL
)
UPDATE customer_metrics m SET
  source = 'woo',
  orders_count = COALESCE(a.orders_all, b.paid_orders_count),
  paid_orders_count = b.paid_orders_count,
  total_spent = b.total_spent,
  aov = CASE WHEN b.paid_orders_count > 0 THEN b.total_spent / b.paid_orders_count ELSE 0 END,
  clv = b.total_spent,
  first_order_at = b.first_order_at,
  last_order_at = b.last_order_at,
  recency_days = round(EXTRACT(EPOCH FROM (now() - b.last_order_at))/86400.0)::int,
  frequency365 = b.frequency365,
  tenure_days = round(EXTRACT(EPOCH FROM (now() - b.first_order_at))/86400.0)::int,
  avg_interpurchase_days = round(g.avg_gap::numeric, 2),
  median_interpurchase_days = round(g.med_gap::numeric, 2),
  cohort_month = to_char(b.first_order_at AT TIME ZONE 'Europe/London', 'YYYY-MM'),
  computed_at = now()
FROM base b, allcounts a, gaps g
WHERE m.customer_key = (SELECT ck FROM tck) AND b.paid_orders_count > 0
RETURNING m.customer_key;`;
}

/**
 * Instant single-customer money: refresh one customer's absolute metric columns
 * from their own paid orders, right after a pushed order upsert, so Customer-360
 * spend/AOV is correct in ~1s instead of waiting for the ~2-min coalesced global
 * recompute (which still runs to reconcile the GLOBAL r/f/m quintiles + segments).
 *
 * UPDATE-only by design: it never creates a row (a brand-new buyer's first row —
 * with proper global quintiles — is the recompute's job) and never demotes a
 * non-buyer (the `paid_orders_count > 0` guard). A merged identity updates the
 * surviving key. Returns how many rows were touched (0 or 1).
 */
export async function refreshCustomerMetric(
  customerKey: string,
  cfg: AnalyticsConfig = defaultAnalyticsConfig,
): Promise<{ updated: number }> {
  const key = customerKey.trim().toLowerCase();
  if (!key) return { updated: 0 };
  // Don't write during a Woo sync (its non-transactional line-item delete+reinsert
  // could make this SUM see an order at £0) or a global recompute (mid DELETE→INSERT
  // of this very row) — the same shields runRecompute/readers already honour. The
  // coalesced recompute is the sole writer in those windows and reconciles the row
  // afterward; skipping only costs the ~1s latency optimization (audit 2026-07-25).
  if ((await isWooSyncRunning()) || (await isRecomputeRunning())) return { updated: 0 };
  const { rows } = await getClient().query(refreshCustomerMetricSql(paidList(cfg)), [key]);
  return { updated: rows.length };
}

// Dedupe to one purchase event per (customer, product, order); median interval + count.
function customerProductStatsSql(paid: string): string {
  return `
INSERT INTO customer_product_stats
  (customer_key, product_id, product_name, times_purchased, total_qty, total_spent,
   first_purchased_at, last_purchased_at, median_interval_days, intervals_count)
WITH paid AS (
  -- The total column is NET of this line's share of the order's refund. Product revenue
  -- used to be gross while customer spend was net, so a £500 order refunded
  -- £400 read as £100 against the customer and £500 against its products.
  SELECT o.id AS order_id, ${foldedCk("o.email_normalized")} AS ck, o.date_created, i.product_id, i.quantity,
    ${netLineTotalSql()} AS total, i.name
  FROM woo_order_items i JOIN woo_orders o ON o.id = i.order_id
  WHERE o.email_normalized IS NOT NULL AND o.status IN (${paid}) AND i.product_id > 0
),
per_order AS (
  SELECT ck, product_id, order_id, MIN(date_created) AS date_created,
    SUM(quantity)::int AS qty, SUM(total::numeric) AS total, MAX(name) AS name
  FROM paid GROUP BY ck, product_id, order_id
),
agg AS (
  SELECT ck, product_id, MAX(name) AS product_name, COUNT(*)::int AS times_purchased,
    SUM(qty)::int AS total_qty, SUM(total) AS total_spent,
    MIN(date_created) AS first_at, MAX(date_created) AS last_at
  FROM per_order GROUP BY ck, product_id
),
gaps AS (
  SELECT ck, product_id, PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY gap) AS med, COUNT(*)::int AS cnt
  FROM (
    SELECT ck, product_id, EXTRACT(EPOCH FROM (date_created - LAG(date_created)
      OVER (PARTITION BY ck, product_id ORDER BY date_created)))/86400.0 AS gap
    FROM per_order
  ) g WHERE gap IS NOT NULL GROUP BY ck, product_id
)
SELECT a.ck, a.product_id, a.product_name, a.times_purchased, a.total_qty, a.total_spent,
  a.first_at, a.last_at, round(g.med::numeric, 2), COALESCE(g.cnt, 0)
FROM agg a LEFT JOIN gaps g ON g.ck = a.ck AND g.product_id = a.product_id;`;
}

function productReplenishmentSql(paid: string): string {
  return `
INSERT INTO product_replenishment
  (product_id, name, sku, brand, buyers_count, repeat_buyers_count, units_sold, net_units, revenue,
   median_cycle_days, p25_cycle_days, p75_cycle_days, intervals_count)
WITH paid AS (
  -- The total column is NET of this line's share of the order's refund (see netLineTotalSql).
  SELECT o.id AS order_id, ${foldedCk("o.email_normalized")} AS ck, o.date_created, i.product_id, i.quantity,
    ${netLineTotalSql()} AS total,
    -- Units on the SAME basis as the total column: each line's quantity pro-rated by
    -- much of its value survived the order's refund. Margin needs both sides of
    -- (revenue - cost * units) measured the same way; it used net revenue and
    -- gross units, which understated every refunded product's margin.
    -- A zero-value line can carry no share of a refund, so its units stand whole.
    i.quantity * COALESCE(${netLineTotalSql()} / NULLIF(i.total::numeric, 0), 1) AS net_qty
  FROM woo_order_items i JOIN woo_orders o ON o.id = i.order_id
  WHERE o.email_normalized IS NOT NULL AND o.status IN (${paid}) AND i.product_id > 0
),
per_order AS (
  SELECT ck, product_id, order_id, MIN(date_created) AS date_created,
    SUM(quantity)::int AS qty, SUM(net_qty::numeric) AS net_qty, SUM(total::numeric) AS total
  FROM paid GROUP BY ck, product_id, order_id
),
buyers AS (
  SELECT product_id, COUNT(DISTINCT ck)::int buyers, SUM(qty)::int units,
         SUM(net_qty) net_units, SUM(total) revenue
  FROM per_order GROUP BY product_id
),
repeats AS (
  SELECT product_id, COUNT(*)::int repeat_buyers FROM (
    SELECT ck, product_id FROM per_order GROUP BY ck, product_id HAVING COUNT(*) >= 2
  ) r GROUP BY product_id
),
gaps AS (
  SELECT product_id,
    PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY gap) med,
    PERCENTILE_CONT(0.25) WITHIN GROUP (ORDER BY gap) p25,
    PERCENTILE_CONT(0.75) WITHIN GROUP (ORDER BY gap) p75,
    COUNT(*)::int cnt
  FROM (
    SELECT product_id, EXTRACT(EPOCH FROM (date_created - LAG(date_created)
      OVER (PARTITION BY ck, product_id ORDER BY date_created)))/86400.0 gap
    FROM per_order
  ) g WHERE gap IS NOT NULL GROUP BY product_id
)
SELECT b.product_id, p.name, p.sku, p.brand, b.buyers, COALESCE(r.repeat_buyers, 0), b.units, b.net_units, b.revenue,
  round(gp.med::numeric, 2), round(gp.p25::numeric, 2), round(gp.p75::numeric, 2), COALESCE(gp.cnt, 0)
FROM buyers b
LEFT JOIN repeats r ON r.product_id = b.product_id
LEFT JOIN gaps gp ON gp.product_id = b.product_id
LEFT JOIN woo_products p ON p.id = b.product_id;`;
}

function categoryReplenishmentSql(paid: string): string {
  return `
INSERT INTO category_replenishment
  (category_id, name, buyers_count, repeat_buyers_count, units_sold, net_units, revenue,
   median_cycle_days, p25_cycle_days, p75_cycle_days, intervals_count)
WITH paid AS (
  -- The total column is NET of this line's share of the order's refund (see netLineTotalSql).
  SELECT o.id AS order_id, ${foldedCk("o.email_normalized")} AS ck, o.date_created, i.product_id, i.quantity,
    ${netLineTotalSql()} AS total,
    -- Same basis as the total column — see the product rollup above.
    i.quantity * COALESCE(${netLineTotalSql()} / NULLIF(i.total::numeric, 0), 1) AS net_qty
  FROM woo_order_items i JOIN woo_orders o ON o.id = i.order_id
  WHERE o.email_normalized IS NOT NULL AND o.status IN (${paid}) AND i.product_id > 0
),
cat AS (
  SELECT p.ck, pc.category_id, p.order_id, p.date_created, p.quantity, p.net_qty, p.total
  FROM paid p JOIN woo_product_categories pc ON pc.product_id = p.product_id
),
per_order AS (
  SELECT ck, category_id, order_id, MIN(date_created) AS date_created,
    SUM(quantity)::int AS qty, SUM(net_qty::numeric) AS net_qty, SUM(total::numeric) AS total
  FROM cat GROUP BY ck, category_id, order_id
),
buyers AS (
  SELECT category_id, COUNT(DISTINCT ck)::int buyers, SUM(qty)::int units,
         SUM(net_qty) net_units, SUM(total) revenue
  FROM per_order GROUP BY category_id
),
repeats AS (
  SELECT category_id, COUNT(*)::int repeat_buyers FROM (
    SELECT ck, category_id FROM per_order GROUP BY ck, category_id HAVING COUNT(*) >= 2
  ) r GROUP BY category_id
),
gaps AS (
  SELECT category_id,
    PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY gap) med,
    PERCENTILE_CONT(0.25) WITHIN GROUP (ORDER BY gap) p25,
    PERCENTILE_CONT(0.75) WITHIN GROUP (ORDER BY gap) p75,
    COUNT(*)::int cnt
  FROM (
    SELECT category_id, EXTRACT(EPOCH FROM (date_created - LAG(date_created)
      OVER (PARTITION BY ck, category_id ORDER BY date_created)))/86400.0 gap
    FROM per_order
  ) g WHERE gap IS NOT NULL GROUP BY category_id
)
SELECT b.category_id, c.name, b.buyers, COALESCE(r.repeat_buyers, 0), b.units, b.net_units, b.revenue,
  round(gp.med::numeric, 2), round(gp.p25::numeric, 2), round(gp.p75::numeric, 2), COALESCE(gp.cnt, 0)
FROM buyers b
LEFT JOIN repeats r ON r.category_id = b.category_id
LEFT JOIN gaps gp ON gp.category_id = b.category_id
LEFT JOIN woo_categories c ON c.id = b.category_id;`;
}

function productDueUpdateSql(cfg: AnalyticsConfig): string {
  const soon = cfg.reorderDueSoonDays;
  const coming = cfg.reorderComingUpDays;
  return `
UPDATE customer_product_stats c SET
  predicted_next_at = CASE WHEN cyc.cycle IS NOT NULL
    THEN c.last_purchased_at + make_interval(days => round(cyc.cycle)::int) END,
  due_status = CASE
    WHEN cyc.cycle IS NULL THEN 'unknown'
    WHEN c.last_purchased_at + make_interval(days => round(cyc.cycle)::int) <= now() THEN 'overdue'
    WHEN c.last_purchased_at + make_interval(days => round(cyc.cycle)::int) <= now() + interval '${soon} days' THEN 'due_soon'
    WHEN c.last_purchased_at + make_interval(days => round(cyc.cycle)::int) <= now() + interval '${coming} days' THEN 'coming_up'
    ELSE 'not_yet' END
FROM (
  SELECT c2.customer_key, c2.product_id,
    COALESCE(c2.median_interval_days, pr.median_cycle_days * ${cfg.replenishmentLeadFraction}) AS cycle
  FROM customer_product_stats c2
  LEFT JOIN product_replenishment pr ON pr.product_id = c2.product_id
) cyc
WHERE cyc.customer_key = c.customer_key AND cyc.product_id = c.product_id;`;
}

function cohortSql(paid: string): string {
  return `
INSERT INTO cohort_retention (cohort_month, cohort_size, revenue, repeat30, repeat60, repeat90, repeat180)
WITH paid_orders AS (
  -- Net partial refunds ex-VAT (matches baseMetricsSql/total_spent) — the refund
  -- fields live on woo_orders, so REFUND_EXVAT_SQL needs it as the sole relation
  -- with unqualified columns (woo_order_items also has a total column).
  SELECT id, ${foldedCk()} AS ck, date_created, ${REFUND_EXVAT_SQL} AS refund_exvat
  FROM woo_orders WHERE email_normalized IS NOT NULL AND status IN (${paid})
),
order_spend AS (
  SELECT po.id, po.ck, po.date_created,
    GREATEST(COALESCE(SUM(i.total::numeric), 0) - po.refund_exvat, 0) AS total
  FROM paid_orders po LEFT JOIN woo_order_items i ON i.order_id = po.id
  GROUP BY po.id, po.ck, po.date_created, po.refund_exvat
),
firsts AS (SELECT ck, MIN(date_created) first_at FROM order_spend GROUP BY ck),
joined AS (
  SELECT to_char(f.first_at AT TIME ZONE 'Europe/London', 'YYYY-MM') cm, f.ck, p.total,
    EXTRACT(EPOCH FROM (p.date_created - f.first_at))/86400.0 AS days
  FROM firsts f JOIN order_spend p ON p.ck = f.ck
)
SELECT cm,
  COUNT(DISTINCT ck)::int,
  SUM(total),
  COUNT(DISTINCT ck) FILTER (WHERE days > 0 AND days <= 30)::int,
  COUNT(DISTINCT ck) FILTER (WHERE days > 0 AND days <= 60)::int,
  COUNT(DISTINCT ck) FILTER (WHERE days > 0 AND days <= 90)::int,
  COUNT(DISTINCT ck) FILTER (WHERE days > 0 AND days <= 180)::int
FROM joined GROUP BY cm;`;
}

function affinitySql(paid: string): string {
  return `
INSERT INTO product_affinity (product_a, product_b, product_b_name, pair_count, support, confidence, lift)
WITH items AS (
  SELECT DISTINCT i.order_id, i.product_id
  FROM woo_order_items i JOIN woo_orders o ON o.id = i.order_id
  WHERE i.product_id > 0 AND o.status IN (${paid})
),
pairs AS (
  SELECT a.product_id pa, b.product_id pb, COUNT(*)::int pair_count
  FROM items a JOIN items b ON a.order_id = b.order_id AND a.product_id <> b.product_id
  GROUP BY a.product_id, b.product_id
),
counts AS (SELECT product_id, COUNT(DISTINCT order_id)::int c FROM items GROUP BY product_id),
total AS (SELECT COUNT(DISTINCT order_id)::numeric n FROM items)
SELECT p.pa, p.pb, pr.name, p.pair_count,
  round(p.pair_count::numeric / (SELECT n FROM total), 6),
  round(p.pair_count::numeric / ca.c, 6),
  round((p.pair_count::numeric / ca.c) / (cb.c::numeric / (SELECT n FROM total)), 4)
FROM pairs p
JOIN counts ca ON ca.product_id = p.pa
JOIN counts cb ON cb.product_id = p.pb
LEFT JOIN woo_products pr ON pr.id = p.pb
WHERE p.pair_count >= 3;`;
}

/* ----------------------------- label pass -------------------------------- */

interface MetricRow {
  customer_key: string;
  recency_days: number | null;
  tenure_days: number | null;
  paid_orders_count: number;
  frequency365: number | null;
  r_score: number;
  f_score: number;
  m_score: number;
  last_order_at: string | null;
  median_interpurchase_days: string | null;
  aov: string | null;
  total_spent: string | null;
}

async function labelPass(cfg: AnalyticsConfig): Promise<void> {
  const client = getClient();
  const { rows } = await client.query<MetricRow>(
    `SELECT customer_key, recency_days, tenure_days, paid_orders_count, frequency365,
            r_score, f_score, m_score, last_order_at, median_interpurchase_days, aov, total_spent
     FROM customer_metrics WHERE source = 'woo'`,
  );
  const now = new Date();
  const payload = rows.map((r) => {
    const lastOrder = r.last_order_at ? new Date(r.last_order_at) : null;
    // Predictions use the MEDIAN interval (robust to outliers).
    const median = r.median_interpurchase_days != null ? Number(r.median_interpurchase_days) : null;
    const predicted = predictNextOrder(lastOrder, median);
    const due = daysUntilDue(predicted, now);
    const seg = rfmSegmentFromScores(r.r_score, r.f_score, r.m_score);
    const band = frequencyBand(r.paid_orders_count, cfg);
    const reord = reorderStatus(due, cfg);
    const health = baseHealth({
      rScore: r.r_score,
      fScore: r.f_score,
      mScore: r.m_score,
      reorderStatus: reord,
      rfmSegment: seg,
      frequencyBand: band,
    });
    // Predictive layer: churn survival vs the customer's own cadence, and a
    // forward 12-month value estimate (ex-VAT, matching total_spent/aov).
    const aov = r.aov != null ? Number(r.aov) : null;
    const pActive = survivalProbability(r.recency_days, median, cfg);
    const churn = churnRiskScore(pActive);
    const pclv = predictedClv(pActive, median, r.frequency365, aov);
    return {
      ck: r.customer_key,
      seg,
      life: lifecycleStage(
        { recencyDays: r.recency_days, tenureDays: r.tenure_days, paidOrdersCount: r.paid_orders_count },
        cfg,
      ),
      band,
      pred: predicted ? predicted.toISOString() : null,
      due,
      reord,
      rconf: reorderConfidence(median, r.paid_orders_count),
      clv: r.total_spent ?? "0",
      pclv: pclv.toFixed(2),
      churn,
      hscore: health.score,
      hstatus: health.status,
    };
  });

  const CHUNK = 1000;
  for (let i = 0; i < payload.length; i += CHUNK) {
    const chunk = payload.slice(i, i + CHUNK);
    await client.query(
      `UPDATE customer_metrics m SET
         rfm_segment = v.seg, lifecycle_stage = v.life, frequency_band = v.band,
         predicted_next_order_at = v.pred::timestamptz, days_until_due = v.due,
         reorder_status = v.reord, reorder_confidence = v.rconf, clv = v.clv::numeric,
         predicted_clv = v.pclv::numeric, churn_risk = v.churn,
         health_score = v.hscore, health_status = v.hstatus
       FROM json_to_recordset($1::json)
         AS v(ck text, seg text, life text, band text, pred text, due int, reord text, rconf text,
              clv text, pclv text, churn int, hscore int, hstatus text)
       WHERE m.customer_key = v.ck`,
      [JSON.stringify(chunk)],
    );
  }
}

/* ------------------------------- runner ---------------------------------- */

async function count(table: string): Promise<number> {
  const { rows } = await getClient().query<{ n: number }>(`SELECT COUNT(*)::int n FROM ${table}`);
  return rows[0]?.n ?? 0;
}

export async function runRecompute(opts: {
  trigger?: "manual" | "scheduled";
  config?: AnalyticsConfig;
} = {}): Promise<RecomputeResult> {
  // Serialize across ALL instances (not just this lambda): the DELETE/TRUNCATE/
  // INSERT below is non-transactional on neon-http, so two overlapping recomputes
  // could interleave and empty customer_metrics → wipe segment membership. If a
  // recompute is already running elsewhere, skip this one (the caller then also
  // skips re-materialize, since status !== "success").
  const lockToken = await tryAcquireLock(RECOMPUTE_LOCK, RECOMPUTE_LOCK_TTL_S);
  if (!lockToken) {
    return { runId: 0, status: "skipped", durationMs: 0, counts: {} };
  }
  // Don't recompute while a Woo sync is mid-flight either: the order sync
  // deletes then re-inserts line items per batch (non-transactional), so a
  // recompute reading in between sees orders with zero items and understates
  // spend. The scheduled pipeline is sequential (sync finishes first) — this
  // guards the manual "Recompute" button racing a webhook-triggered sync.
  if (await isWooSyncRunning()) {
    await releaseLock(RECOMPUTE_LOCK, lockToken);
    return { runId: 0, status: "skipped", durationMs: 0, counts: {}, error: "woo sync in progress" };
  }
  // Nor while segments are being materialized off the current tables: the
  // DELETE/TRUNCATE below would pull the base out from under an evaluation
  // that is already in flight. Same shape as the Woo-sync check above; this is
  // the other half of the two-key mutex described at MATERIALIZE_LOCK.
  if (await isMaterializeRunning()) {
    await releaseLock(RECOMPUTE_LOCK, lockToken);
    return { runId: 0, status: "skipped", durationMs: 0, counts: {}, error: "segment materialize in progress" };
  }

  const cfg = opts.config ?? defaultAnalyticsConfig;
  const paid = paidList(cfg);
  const db = await getDb();
  const started = Date.now();
  // Create the run INSIDE the try so a failure here still reaches the finally that
  // releases the lock — otherwise a throw from the insert would strand the lock for
  // the full TTL (~15 min). The catch guards `run` since it may be unset if it threw.
  let run: { id: number } | undefined;

  try {
    const client = getClient();
    [run] = await db
      .insert(syncRuns)
      .values({ type: "recompute", status: "running", trigger: opts.trigger ?? "manual" })
      .returning();
    // Manually created contacts (source='manual') and imported subscribers
    // (source='subscriber') survive recompute; one that has since placed a PAID
    // order is rebuilt as a woo row (its notes/tags/etc live in satellite tables
    // keyed by customer_key). The paid-status filter (§audit #10) is essential:
    // without it, a non-buyer whose email appears on an abandoned/unpaid order
    // would be deleted here and never re-inserted (baseMetricsSql inserts paid
    // only), silently vanishing from Contacts.
    await client.query(
      `DELETE FROM customer_metrics WHERE source = 'woo'
         OR customer_key IN (SELECT DISTINCT ${foldedCk()} FROM woo_orders
              WHERE email_normalized IS NOT NULL AND status IN (${paid}))
         -- Merged-away identities must never hold a metrics row: their orders
         -- are folded into the surviving key by baseMetricsSql (see foldedCk).
         OR customer_key IN (SELECT old_key FROM customer_aliases)`,
    );
    await client.query(
      `TRUNCATE customer_product_stats, product_replenishment, category_replenishment, cohort_retention, product_affinity`,
    );
    await client.query(baseMetricsSql(paid));
    await labelPass(cfg);
    await client.query(customerProductStatsSql(paid));
    await client.query(productReplenishmentSql(paid));
    await client.query(categoryReplenishmentSql(paid));
    await client.query(productDueUpdateSql(cfg));
    await client.query(cohortSql(paid));
    await client.query(affinitySql(paid));
    await client.query(crmSpineSafetyNetSql());

    const counts = {
      customers: await count("customer_metrics"),
      customerProducts: await count("customer_product_stats"),
      products: await count("product_replenishment"),
      categories: await count("category_replenishment"),
      cohorts: await count("cohort_retention"),
      affinityPairs: await count("product_affinity"),
    };
    const durationMs = Date.now() - started;
    await db
      .update(syncRuns)
      .set({ status: "success", finishedAt: new Date(), durationMs, stats: counts })
      .where(eq(syncRuns.id, run.id));

    return { runId: run.id, status: "success", durationMs, counts };
  } catch (err) {
    const durationMs = Date.now() - started;
    const message = err instanceof Error ? err.message : String(err);
    if (run) {
      await db
        .update(syncRuns)
        .set({ status: "error", finishedAt: new Date(), durationMs, error: message })
        .where(eq(syncRuns.id, run.id));
    }
    return { runId: run?.id ?? 0, status: "error", durationMs, counts: {}, error: message };
  } finally {
    await releaseLock(RECOMPUTE_LOCK, lockToken);
    // Bust derived caches on success AND failure — the rebuild mutates the
    // metric tables stage by stage, so an errored run has usually already
    // changed what the caches were built from (audit C8).
    if (run) await bustCache("pulse", "analytics", "company", "orders");
  }
}
