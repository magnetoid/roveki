import { getClient } from "@/db";
import { getAttributionWindowDays } from "@/lib/settings";
import { defaultAnalyticsConfig } from "@/lib/analytics/config";

/**
 * Click-based, last-touch revenue attribution — shared by campaigns and
 * automations. An order counts for whichever tracked email click (campaign OR
 * automation) is the LATEST click by that customer before the order, within
 * the attribution window (Settings → Data; default 5 days). Winner selection
 * runs across BOTH surfaces first and is only then filtered — a later
 * automation click correctly takes an order away from an earlier campaign
 * click, and vice versa.
 *
 * Clicks, not opens: Apple MPP auto-fires open pixels, so opens over-attribute.
 * Revenue = order total net of refunds, floored at 0 — the storefront (inc-VAT)
 * figure, intentionally different from customer_metrics' ex-VAT spend.
 *
 * Computed on the fly: woo_orders is upsert-only (never rebuilt), both join
 * sides are indexed, and orders trickle in for days after a send — a
 * materialized table would need its own cron + invalidation for no accuracy
 * gain at this scale.
 */

export interface AttributionTotals {
  orders: number;
  revenue: string;
  buyers: number;
}

const ZERO: AttributionTotals = { orders: 0, revenue: "0", buyers: 0 };

/** Test seam: callers never pass this; tests pin the window explicitly. */
export interface AttributionOpts {
  windowDays?: number;
}

async function windowDays(opts?: AttributionOpts): Promise<number> {
  return opts?.windowDays ?? (await getAttributionWindowDays());
}

/** The last-touch winner set: one row per attributed order. `since` bounds the
 * order scan (clicks can only precede orders, so it bounds the join too). */
function winsCte(): string {
  return `
    SELECT DISTINCT ON (o.id)
           o.id            AS order_id,
           o.number        AS order_number,
           o.date_created  AS date_created,
           GREATEST(o.total::numeric - COALESCE(o.refunded_total::numeric, 0), 0) AS revenue,
           e.campaign_id   AS campaign_id,
           e.action_id     AS action_id,
           e.customer_key  AS customer_key,
           e.created_at    AS clicked_at
      FROM woo_orders o
      JOIN email_events e
        ON e.customer_key = o.email_normalized
       AND e.type = 'click'
       AND o.date_created >= e.created_at
       AND o.date_created <  e.created_at + make_interval(days => $1)
     WHERE o.email_normalized IS NOT NULL
       AND o.status = ANY($2)
       AND o.date_created >= $3
     ORDER BY o.id, e.created_at DESC`;
}

const paid = () => defaultAnalyticsConfig.paidStatuses;

/** 12 months bounds every aggregate scan; per-campaign scans start at the
 * campaign's own start (clicks can't exist before it). */
function defaultSince(): Date {
  return new Date(Date.now() - 365 * 86_400_000);
}

export async function attributionForCampaign(
  campaignId: number,
  opts?: AttributionOpts,
): Promise<AttributionTotals & { conversionPct: number | null }> {
  const days = await windowDays(opts);
  const { rows } = await getClient().query<{ orders: number; revenue: string; buyers: number; sent: number | null }>(
    `WITH wins AS (${winsCte()})
     SELECT count(*)::int                        AS orders,
            COALESCE(sum(revenue), 0)::text      AS revenue,
            count(distinct customer_key)::int    AS buyers,
            (SELECT sent_count FROM campaigns WHERE id = $4) AS sent
       FROM wins
      WHERE campaign_id = $4`,
    [days, paid(), defaultSince(), campaignId],
  );
  const r = rows[0];
  if (!r) return { ...ZERO, conversionPct: null };
  const conversionPct = r.sent && r.sent > 0 ? Math.round((r.buyers / r.sent) * 1000) / 10 : null;
  return { orders: r.orders, revenue: r.revenue, buyers: r.buyers, conversionPct };
}

/** One grouped query for the list page. Campaigns with no wins are absent. */
export async function attributionForCampaigns(
  ids: number[],
  opts?: AttributionOpts,
): Promise<Map<number, AttributionTotals>> {
  if (!ids.length) return new Map();
  const days = await windowDays(opts);
  const { rows } = await getClient().query<{ campaign_id: number; orders: number; revenue: string; buyers: number }>(
    `WITH wins AS (${winsCte()})
     SELECT campaign_id, count(*)::int AS orders, COALESCE(sum(revenue), 0)::text AS revenue,
            count(distinct customer_key)::int AS buyers
       FROM wins
      WHERE campaign_id = ANY($4)
      GROUP BY campaign_id`,
    [days, paid(), defaultSince(), ids],
  );
  return new Map(rows.map((r) => [r.campaign_id, { orders: r.orders, revenue: r.revenue, buyers: r.buyers }]));
}

/** Track-B surface: totals for one automation action (per-step drilldown). */
export async function attributionForAction(actionId: number, opts?: AttributionOpts): Promise<AttributionTotals> {
  const days = await windowDays(opts);
  const { rows } = await getClient().query<{ orders: number; revenue: string; buyers: number }>(
    `WITH wins AS (${winsCte()})
     SELECT count(*)::int AS orders, COALESCE(sum(revenue), 0)::text AS revenue,
            count(distinct customer_key)::int AS buyers
       FROM wins
      WHERE action_id = $4`,
    [days, paid(), defaultSince(), actionId],
  );
  return rows[0] ?? ZERO;
}

/** Track-B surface: totals for a whole automation (all its send actions). */
export async function attributionForAutomation(automationId: number, opts?: AttributionOpts): Promise<AttributionTotals> {
  const days = await windowDays(opts);
  const { rows } = await getClient().query<{ orders: number; revenue: string; buyers: number }>(
    `WITH wins AS (${winsCte()})
     SELECT count(*)::int AS orders, COALESCE(sum(w.revenue), 0)::text AS revenue,
            count(distinct w.customer_key)::int AS buyers
       FROM wins w
       JOIN automation_actions aa ON aa.id = w.action_id
      WHERE aa.automation_id = $4`,
    [days, paid(), defaultSince(), automationId],
  );
  return rows[0] ?? ZERO;
}

export interface AttributedOrderRow {
  orderId: number;
  number: string | null;
  revenue: string;
  dateCreated: Date;
  customerKey: string;
  customerName: string | null;
  clickedAt: Date;
}

/** The attributed-orders table on a campaign report (newest first). */
export async function attributedOrders(
  campaignId: number,
  { limit = 10, offset = 0 }: { limit?: number; offset?: number } = {},
  opts?: AttributionOpts,
): Promise<{ rows: AttributedOrderRow[]; total: number }> {
  const days = await windowDays(opts);
  const capped = Math.min(100, Math.max(1, limit));
  const { rows } = await getClient().query<AttributedOrderRow & { total: number }>(
    `WITH wins AS (${winsCte()})
     SELECT w.order_id                          AS "orderId",
            w.order_number                      AS "number",
            w.revenue::text                     AS revenue,
            w.date_created                      AS "dateCreated",
            w.customer_key                      AS "customerKey",
            NULLIF(TRIM(COALESCE(m.first_name, '') || ' ' || COALESCE(m.last_name, '')), '') AS "customerName",
            w.clicked_at                        AS "clickedAt",
            count(*) OVER ()::int               AS total
       FROM wins w
       LEFT JOIN customer_metrics m ON m.customer_key = w.customer_key
      WHERE w.campaign_id = $4
      ORDER BY w.date_created DESC
      LIMIT $5 OFFSET $6`,
    [days, paid(), defaultSince(), campaignId, capped, Math.max(0, offset)],
  );
  const total = rows[0]?.total ?? 0;
  return {
    rows: rows.map((row) => {
      const { total: omit, ...r } = row;
      void omit;
      return r;
    }),
    total,
  };
}

/**
 * Every customer this campaign can claim an order from, as a lookup set.
 *
 * The report's recipient table marks the rows that went click → order, and
 * `attributedOrders()` cannot answer that: it returns the latest 10 ORDERS,
 * so a buyer whose order fell off page one would silently render as "clicked"
 * only. This is the same wins CTE reduced to its distinct keys — one extra
 * query rather than a per-row lookup, and bounded by the attribution window
 * like everything else here.
 */
export async function attributedBuyerKeys(campaignId: number, opts?: AttributionOpts): Promise<Set<string>> {
  const days = await windowDays(opts);
  const { rows } = await getClient().query<{ customerKey: string }>(
    `WITH wins AS (${winsCte()})
     SELECT DISTINCT customer_key AS "customerKey" FROM wins WHERE campaign_id = $4`,
    [days, paid(), defaultSince(), campaignId],
  );
  return new Set(rows.map((r) => r.customerKey));
}

/**
 * Everything attributed since an instant — campaign AND action wins together.
 * My Day's "This week" row: what the CRM's own nudges can be shown to have
 * brought in since Monday. `since` bounds the order scan, so a week is cheap.
 */
export async function attributionSince(
  since: Date,
  opts?: AttributionOpts,
): Promise<{ revenue: string; orders: number }> {
  const days = await windowDays(opts);
  const { rows } = await getClient().query<{ revenue: string; orders: number }>(
    `WITH wins AS (${winsCte()})
     SELECT COALESCE(sum(revenue), 0)::text AS revenue, count(*)::int AS orders
       FROM wins`,
    [days, paid(), since],
  );
  return { revenue: rows[0]?.revenue ?? "0", orders: rows[0]?.orders ?? 0 };
}

/** Campaigns-page KPI: campaign-attributed revenue/orders, last 30 days. */
export async function attributionKpis(opts?: AttributionOpts): Promise<{ revenue30d: string; orders30d: number }> {
  const days = await windowDays(opts);
  const since = new Date(Date.now() - 30 * 86_400_000);
  const { rows } = await getClient().query<{ revenue: string; orders: number }>(
    `WITH wins AS (${winsCte()})
     SELECT COALESCE(sum(revenue), 0)::text AS revenue, count(*)::int AS orders
       FROM wins
      WHERE campaign_id IS NOT NULL`,
    [days, paid(), since],
  );
  return { revenue30d: rows[0]?.revenue ?? "0", orders30d: rows[0]?.orders ?? 0 };
}
