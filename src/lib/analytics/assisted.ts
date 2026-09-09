/**
 * CRM-assisted sales analytics (orders program, piece 3). Measures the CRM's
 * contribution to store sales: how much paid revenue is CRM-assisted vs organic,
 * and how the draft funnel converts (created → sent → paid) plus open pipeline.
 *
 * "Assisted" is anchored on the CRM-side link, NOT the store: an order is assisted
 * iff a matching `order_drafts` row exists (`order_drafts.woo_order_id = o.id`,
 * 1:1 via the partial unique index). The `_roveki_draft_id` order meta is not
 * synced, so this join is the authoritative signal. Paid/revenue/window follow the
 * shared analytics convention (config paid statuses, inc-VAT `total`, London-day
 * window via `winArgs`), so figures reconcile with the rest of the analytics page.
 */
import { getClient } from "@/db";
import { cached } from "@/lib/cache";
import { defaultAnalyticsConfig as cfg } from "@/lib/analytics/config";
import { winArgs, winKey, type Win } from "@/lib/analytics/deepdive";

const PAID = cfg.paidStatuses;
/** Order statuses that mean a sent quote is still IN-FLIGHT (awaiting payment) —
 * so it counts as open pipeline. A linked order in any other state is either
 * converted (paid) or dead (cancelled/refunded/failed/trashed) and is NOT open. */
const OPEN_ORDER_STATUSES = ["pending", "on-hold"];

export interface AssistedSplit {
  assisted: { revenue: number; orders: number };
  organic: { revenue: number; orders: number };
  /** Assisted revenue as a whole-number % of total paid revenue (0 when none). */
  assistedPct: number;
}

/** NET paid store revenue over the window, split by assisted (a matching draft)
 * vs organic. The unique index on `woo_order_id` means each order matches at
 * most one draft, so the LEFT JOIN never fans out.
 *
 * Refund attribution matches the page's "Net revenue" card EXACTLY — refunds are
 * counted in the window they were ISSUED (`refunded_at`, falling back to the
 * order date for rows synced before that column existed), not the window the
 * order was created in. This previously differed: assisted subtracted refunds by
 * order date, so a December order refunded in January reduced December here and
 * January there, and the two cards on the same page disagreed by that amount.
 * Only refunds on orders whose SALE is counted (status in PAID) are subtracted,
 * for the same reason the card does it — a fully-refunded order flips to status
 * 'refunded', so its sale was never in gross and subtracting its refund would
 * count it twice. */
export async function assistedSalesSplit(w?: Win): Promise<AssistedSplit> {
  return cached(`analytics:assisted:split:${winKey(w)}`, 300, () => assistedSalesSplitUncached(w));
}

async function assistedSalesSplitUncached(w?: Win): Promise<AssistedSplit> {
  const c = getClient();
  const [from, to] = winArgs(w);
  const { rows } = await c.query<{ assisted: boolean; revenue: string; orders: number }>(
    `SELECT (d.id IS NOT NULL) AS assisted,
            (coalesce(sum(o.total::numeric) FILTER (
                WHERE ($2::timestamptz IS NULL OR o.date_created >= $2)
                  AND ($3::timestamptz IS NULL OR o.date_created <  $3)
              ), 0)
             - coalesce(sum(o.refunded_total::numeric) FILTER (
                WHERE o.refunded_total IS NOT NULL
                  AND ($2::timestamptz IS NULL OR coalesce(o.refunded_at, o.date_created) >= $2)
                  AND ($3::timestamptz IS NULL OR coalesce(o.refunded_at, o.date_created) <  $3)
              ), 0))::numeric AS revenue,
            count(*) FILTER (
                WHERE ($2::timestamptz IS NULL OR o.date_created >= $2)
                  AND ($3::timestamptz IS NULL OR o.date_created <  $3)
              )::int AS orders
       FROM woo_orders o
       LEFT JOIN order_drafts d ON d.woo_order_id = o.id
      WHERE o.status = ANY($1)
        AND (
          (($2::timestamptz IS NULL OR o.date_created >= $2) AND ($3::timestamptz IS NULL OR o.date_created < $3))
          OR (o.refunded_total IS NOT NULL
              AND ($2::timestamptz IS NULL OR coalesce(o.refunded_at, o.date_created) >= $2)
              AND ($3::timestamptz IS NULL OR coalesce(o.refunded_at, o.date_created) <  $3))
        )
      GROUP BY 1`,
    [PAID, from, to],
  );
  const empty = { revenue: 0, orders: 0 };
  let assisted = { ...empty };
  let organic = { ...empty };
  for (const r of rows) {
    const bucket = { revenue: Number(r.revenue), orders: Number(r.orders) };
    if (r.assisted) assisted = bucket;
    else organic = bucket;
  }
  const total = assisted.revenue + organic.revenue;
  const assistedPct = total > 0 ? Math.round((assisted.revenue / total) * 100) : 0;
  return { assisted, organic, assistedPct };
}

export interface AssistedFunnel {
  created: number;
  sent: number;
  paid: number;
  /** sent/created and paid/sent as whole-number %s (0 when the denominator is 0). */
  sentRate: number;
  paidRate: number;
}

/** Draft funnel cohorted by draft creation date in the window: how many drafts
 * were created → reached the store (a pending order was created) → converted (the
 * linked order is paid). "Paid" is display-derived from the linked order's status,
 * so draft status is never auto-advanced. */
export async function assistedFunnel(w?: Win): Promise<AssistedFunnel> {
  // Short TTL on purpose: this reads order_drafts, and NOTHING busts the cache
  // when a draft is created or sent — the TTL is its only invalidation.
  return cached(`analytics:assisted:funnel:${winKey(w)}`, 120, () => assistedFunnelUncached(w));
}

async function assistedFunnelUncached(w?: Win): Promise<AssistedFunnel> {
  const c = getClient();
  const [from, to] = winArgs(w);
  const { rows } = await c.query<{ created: number; sent: number; paid: number }>(
    `SELECT count(*)::int                                                   AS created,
            count(*) FILTER (WHERE d.woo_order_id IS NOT NULL)::int          AS sent,
            count(*) FILTER (WHERE o.status = ANY($1))::int                  AS paid
       FROM order_drafts d
       LEFT JOIN woo_orders o ON o.id = d.woo_order_id
      WHERE ($2::timestamptz IS NULL OR d.created_at >= $2)
        AND ($3::timestamptz IS NULL OR d.created_at <  $3)`,
    [PAID, from, to],
  );
  const r = rows[0] ?? { created: 0, sent: 0, paid: 0 };
  const created = Number(r.created);
  const sent = Number(r.sent);
  const paid = Number(r.paid);
  return {
    created,
    sent,
    paid,
    sentRate: created > 0 ? Math.round((sent / created) * 100) : 0,
    paidRate: sent > 0 ? Math.round((paid / sent) * 100) : 0,
  };
}

export interface AssistedPipeline {
  openDrafts: number;
  pipelineValue: number;
}

/** Current snapshot (not window-bound): open drafts — a working draft (no order
 * yet) or a sent quote whose linked order is still awaiting payment — and their
 * total £ value (Σ quantity × unitAmount, plus delivery). A draft whose order has converted
 * (paid) OR died (cancelled/refunded/failed) is NOT open. `baseCurrency` (the
 * store currency) filters out foreign-currency drafts so the total isn't a mix of
 * currencies rendered as one; null-currency drafts are assumed to be base. */
/* Deliberately NOT cached: the UI labels this figure "(now)". It reads
 * order_drafts, which nothing busts, and it is cheap — one CTE and two scalar
 * subqueries over a small table. A cached "now" is just a wrong number. */
export async function assistedPipeline(baseCurrency?: string): Promise<AssistedPipeline> {
  const c = getClient();
  const { rows } = await c.query<{ open_drafts: number; pipeline_value: string }>(
    `WITH open_d AS (
        SELECT d.id
          FROM order_drafts d
          LEFT JOIN woo_orders o ON o.id = d.woo_order_id
         WHERE d.status IN ('draft', 'sent')
           AND (o.id IS NULL OR o.status = ANY($1))
           AND ($2::text IS NULL OR d.currency IS NULL OR d.currency = $2)
     )
     SELECT count(*)::int AS open_drafts,
            (coalesce((SELECT sum(i.quantity * i.unit_amount)
                         FROM order_draft_items i
                        WHERE i.draft_id IN (SELECT id FROM open_d)), 0)
             -- Delivery counts too: it is part of what the customer is quoted and
             -- what the pay-link collects, so a goods-only pipeline would disagree
             -- with the total shown on every quote.
             + coalesce((SELECT sum(d2.shipping_amount)
                           FROM order_drafts d2
                          WHERE d2.id IN (SELECT id FROM open_d)), 0))::numeric AS pipeline_value
       FROM open_d`,
    [OPEN_ORDER_STATUSES, baseCurrency ?? null],
  );
  const r = rows[0] ?? { open_drafts: 0, pipeline_value: "0" };
  return { openDrafts: Number(r.open_drafts), pipelineValue: Number(r.pipeline_value) };
}
