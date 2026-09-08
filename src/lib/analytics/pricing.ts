/**
 * WHAT EACH CLINIC ACTUALLY PAYS, versus what everyone else pays.
 *
 * `woo_order_items` stores both `subtotal` (before discount) and `total`
 * (after), so the price a clinic really got is a subtraction nobody was
 * performing. `customer_profile.agreed_pricing` exists to record a negotiated
 * rate and is free text that is empty on every profile — so this compares
 * against the market rate rather than against a promise, which is the only
 * comparison the data can actually support.
 *
 * THREE DECISIONS THAT DECIDE WHETHER THE NUMBERS MEAN ANYTHING:
 *
 * 1. **Zero-value lines are excluded.** 47,500 of 291,352 item lines — 16% —
 *    have `total = 0`. They are "Buy 4 Get 1 Free" allocations, bundled
 *    aftercare and promotional add-ons. A free item is not a price, and
 *    averaging it in drags every figure toward zero. Excluded, and COUNTED, so
 *    the exclusion is visible rather than hidden in a WHERE clause.
 *
 * 2. **Refunds are NOT netted off**, unlike every revenue figure in this app.
 *    Those answer "what did we keep"; this one answers "what were they
 *    charged". A partially refunded order would otherwise report a unit price
 *    the clinic was never quoted. `netLineTotalSql()` is deliberately not used
 *    here — that is a difference from the revenue queries, not an oversight.
 *
 * 3. **Unit price is `total / quantity`**, so a line of 4 at £240 is £60 each
 *    and compares directly with a line of 1 at £60.
 */
import { getClient } from "@/db";
import { defaultAnalyticsConfig as cfg } from "@/lib/analytics/config";
import { foldedCk } from "@/lib/analytics/recompute";

const PAID = cfg.paidStatuses.map((s) => `'${s.replace(/'/g, "''")}'`).join(",");

/** Lines that represent a real purchase price. Shared so every figure below
 * counts the same population — the moment two of them disagree on what a price
 * is, the comparison between them is meaningless. */
/** The clinic a line belongs to, with merged identities folded together.
 *
 * Orders keep arriving under a merged-away address forever — the Woo mirror
 * re-imports them — so keying on the raw billing email splits one clinic into
 * several. On the contact page that produced two panels contradicting each
 * other about the same clinic and the same product: this card said "29% above
 * the market" while the Products table above it, which folds correctly, showed
 * them 0.2% below. Every other read on that page resolves through
 * customer_aliases; so does this one now. */
const CLINIC = foldedCk("o.email_normalized");

const PRICED_LINES = `
  FROM woo_order_items i
  JOIN woo_orders o ON o.id = i.order_id
 WHERE o.status IN (${PAID})
   AND i.quantity > 0
   AND i.total IS NOT NULL
   AND i.total::numeric > 0
   -- product_id 0 is WooCommerce's sentinel for a deleted or custom line, not a
   -- product. Grouping by it pools unrelated one-off items into a single
   -- pseudo-product and computes a "market rate" across things that were never
   -- comparable — which then reports real clinics as paying 84% under it.
   AND i.product_id > 0`;

const num = (v: unknown): number => (v == null ? 0 : Number(v));

export interface ProductPriceSpread {
  productId: number;
  clinics: number;
  lines: number;
  units: number;
  avgPaid: number;
  medianPaid: number;
  minPaid: number;
  maxPaid: number;
  /** Average pre-discount price on the same lines. */
  avgList: number;
  /** How far below list the average clinic actually pays, as a percentage. */
  discountDepthPct: number;
  /** Lines excluded as free/promotional — reported, not silently dropped. */
  freeLines: number;
}

/** The price range one product sells at across every clinic that buys it. */
export async function productPriceSpread(productId: number): Promise<ProductPriceSpread | null> {
  const { rows } = await getClient().query(
    `SELECT count(DISTINCT ${CLINIC})::int                  AS clinics,
            count(*)::int                                    AS lines,
            sum(i.quantity)::int                             AS units,
            avg(i.total::numeric / i.quantity)               AS avg_paid,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY i.total::numeric / i.quantity) AS median_paid,
            min(i.total::numeric / i.quantity)               AS min_paid,
            max(i.total::numeric / i.quantity)               AS max_paid,
            avg(COALESCE(i.subtotal::numeric, i.total::numeric) / i.quantity) AS avg_list
       ${PRICED_LINES}
         AND i.product_id = $1`,
    [productId],
  );
  const r = rows[0] as Record<string, unknown> | undefined;
  if (!r || num(r.lines) === 0) return null;

  const free = await getClient().query(
    `SELECT count(*)::int AS n
       FROM woo_order_items i
       JOIN woo_orders o ON o.id = i.order_id
      WHERE o.status IN (${PAID}) AND i.product_id = $1 AND i.product_id > 0
        AND i.quantity > 0 AND COALESCE(i.total::numeric, 0) = 0`,
    [productId],
  );

  const avgPaid = num(r.avg_paid);
  const avgList = num(r.avg_list);
  return {
    productId,
    clinics: num(r.clinics),
    lines: num(r.lines),
    units: num(r.units),
    avgPaid,
    medianPaid: num(r.median_paid),
    minPaid: num(r.min_paid),
    maxPaid: num(r.max_paid),
    avgList,
    discountDepthPct: avgList > 0 ? ((avgList - avgPaid) / avgList) * 100 : 0,
    freeLines: num((free.rows[0] as { n?: unknown })?.n),
  };
}

export interface ClinicProductPrice {
  productId: number;
  name: string;
  orders: number;
  units: number;
  /** What this clinic pays per unit, averaged over their own lines. */
  avgPaid: number;
  /** What every clinic pays per unit, averaged over all of theirs. */
  marketAvg: number;
  /** Negative = this clinic pays less than the market. */
  variancePct: number;
}

/**
 * What one clinic pays for each thing they buy, against the market rate.
 *
 * `minLines` guards the comparison: a clinic that bought something once, on
 * offer, is not evidence of a pricing arrangement, and a list full of one-off
 * purchases would bury the accounts where a real pattern exists.
 */
export async function clinicPricing(
  customerKey: string,
  opts: { minLines?: number; limit?: number } = {},
): Promise<ClinicProductPrice[]> {
  const minLines = Math.max(1, opts.minLines ?? 2);
  const limit = Math.max(1, Math.min(200, opts.limit ?? 50));
  const { rows } = await getClient().query(
    `WITH priced AS (
       SELECT i.product_id, ${CLINIC} AS ck, i.quantity,
              i.total::numeric / i.quantity AS unit, i.order_id
         ${PRICED_LINES}
     ),
     market AS (
       SELECT product_id, avg(unit) AS market_avg FROM priced GROUP BY product_id
     ),
     mine AS (
       SELECT product_id,
              count(DISTINCT order_id)::int AS orders,
              sum(quantity)::int            AS units,
              avg(unit)                     AS avg_paid,
              count(*)::int                 AS lines
         FROM priced WHERE ck = $1 GROUP BY product_id
     )
     SELECT m.product_id, COALESCE(p.name, 'Product ' || m.product_id) AS name,
            m.orders, m.units, m.avg_paid, k.market_avg
       FROM mine m
       JOIN market k ON k.product_id = m.product_id
       LEFT JOIN woo_products p ON p.id = m.product_id
      WHERE m.lines >= $2
      ORDER BY abs(m.avg_paid - k.market_avg) / NULLIF(k.market_avg, 0) DESC NULLS LAST
      LIMIT $3`,
    [customerKey, minLines, limit],
  );
  return (rows as Record<string, unknown>[]).map((r) => {
    const avgPaid = num(r.avg_paid);
    const marketAvg = num(r.market_avg);
    return {
      productId: num(r.product_id),
      name: String(r.name ?? ""),
      orders: num(r.orders),
      units: num(r.units),
      avgPaid,
      marketAvg,
      variancePct: marketAvg > 0 ? ((avgPaid - marketAvg) / marketAvg) * 100 : 0,
    };
  });
}

export interface PricingOutlier extends ClinicProductPrice {
  customerKey: string;
  customerName: string | null;
  /** Cash difference against the market rate over the units they have bought. */
  gapValue: number;
}

/**
 * The clinic/product pairs furthest from the market rate, by money rather than
 * by percentage — a 40% discount on a £3 mask matters less than 8% on Sculptra,
 * and sorting by percentage puts the mask first.
 */
export async function pricingOutliers(
  opts: { direction?: "below" | "above"; minLines?: number; limit?: number } = {},
): Promise<PricingOutlier[]> {
  const below = (opts.direction ?? "below") === "below";
  const minLines = Math.max(1, opts.minLines ?? 3);
  const limit = Math.max(1, Math.min(200, opts.limit ?? 25));
  const { rows } = await getClient().query(
    `WITH priced AS (
       SELECT i.product_id, ${CLINIC} AS ck, i.quantity,
              i.total::numeric / i.quantity AS unit, i.order_id
         ${PRICED_LINES}
     ),
     market AS (SELECT product_id, avg(unit) AS market_avg FROM priced GROUP BY product_id),
     per AS (
       SELECT product_id, ck,
              count(DISTINCT order_id)::int AS orders,
              sum(quantity)::int            AS units,
              avg(unit)                     AS avg_paid,
              count(*)::int                 AS lines
         FROM priced GROUP BY product_id, ck
     )
     SELECT per.product_id, per.ck, per.orders, per.units, per.avg_paid, k.market_avg,
            COALESCE(p.name, 'Product ' || per.product_id) AS name,
            cm.first_name, cm.last_name, cm.email,
            (k.market_avg - per.avg_paid) * per.units AS gap_value
       FROM per
       JOIN market k ON k.product_id = per.product_id
       LEFT JOIN woo_products p ON p.id = per.product_id
       LEFT JOIN customer_metrics cm ON cm.customer_key = per.ck
      WHERE per.lines >= $1
        AND k.market_avg > 0
        AND ${below ? "per.avg_paid < k.market_avg" : "per.avg_paid > k.market_avg"}
      ORDER BY ${below ? "gap_value DESC" : "gap_value ASC"}
      LIMIT $2`,
    [minLines, limit],
  );
  return (rows as Record<string, unknown>[]).map((r) => {
    const avgPaid = num(r.avg_paid);
    const marketAvg = num(r.market_avg);
    const name = [r.first_name, r.last_name].filter(Boolean).join(" ").trim();
    return {
      productId: num(r.product_id),
      name: String(r.name ?? ""),
      customerKey: String(r.ck ?? ""),
      customerName: name || (r.email ? String(r.email) : null),
      orders: num(r.orders),
      units: num(r.units),
      avgPaid,
      marketAvg,
      variancePct: marketAvg > 0 ? ((avgPaid - marketAvg) / marketAvg) * 100 : 0,
      gapValue: Math.abs(num(r.gap_value)),
    };
  });
}
