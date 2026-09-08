/** Tunable thresholds for the analytics engine. Defaults are sensible for a
 *  consumer/skincare store; the Settings UI can override these later. */
export interface AnalyticsConfig {
  /** Order statuses that count as real revenue/behaviour. */
  paidStatuses: string[];
  /** Lifecycle recency thresholds (days). */
  newDays: number;
  activeDays: number;
  atRiskDays: number;
  lapsedDays: number;
  /** Frequency band cutoffs (paid order count). */
  occasionalMax: number; // <= this (and >1) = occasional
  regularMax: number; // <= this = regular; above = frequent/VIP
  /** Reorder window thresholds (days until predicted next order). */
  reorderDueSoonDays: number;
  reorderComingUpDays: number;
  /** Minimum orders before an inter-purchase interval is meaningful. */
  minOrdersForInterval: number;
  /** Fraction of a product's median cycle after which a buyer is "due". */
  replenishmentLeadFraction: number;
}

export const defaultAnalyticsConfig: AnalyticsConfig = {
  paidStatuses: ["completed", "processing"],
  newDays: 30,
  activeDays: 90,
  atRiskDays: 180,
  lapsedDays: 365,
  occasionalMax: 3,
  regularMax: 8,
  reorderDueSoonDays: 7,
  reorderComingUpDays: 14,
  minOrdersForInterval: 2,
  replenishmentLeadFraction: 0.8,
};

/**
 * An order's refunded amount converted to the ex-VAT basis customer spend uses.
 *
 * `refunded_total` is the inc-VAT grand total Woo refunded; line-item spend is
 * ex-VAT — subtracting one from the other over-penalises every refund by the
 * VAT rate. Pro-rating by the order's own ex-VAT fraction
 * (`(total - total_tax) / total`) converts it without assuming a rate, and
 * LEAST() guards a refund recorded larger than the order. Evaluates to 0 when
 * there is no refund. Column references are unqualified — embed it only where
 * a woo_orders row is the sole relation in scope (woo_order_items also has a
 * `total` column, which would be ambiguous in a join).
 */
export function refundExVatSql(prefix = ""): string {
  const t = prefix ? `${prefix}.` : "";
  return `CASE
  WHEN ${t}refunded_total IS NOT NULL AND ${t}total::numeric > 0
  THEN LEAST(${t}refunded_total::numeric, ${t}total::numeric)
       * (${t}total::numeric - COALESCE(${t}total_tax, 0)::numeric) / ${t}total::numeric
  ELSE 0 END`;
}

/** The unqualified form. Use `refundExVatSql("o")` where woo_order_items is also
 * in scope — its `total` column makes the bare reference ambiguous. */
export const REFUND_EXVAT_SQL = refundExVatSql();

/**
 * One order line's spend, net of that line's share of the order's refund.
 *
 * Customer spend has netted refunds for a long time; PRODUCT revenue never did.
 * Same order, two numbers: a £500 order refunded £400 showed **£100** against
 * the customer and **£500** against the products in it. Every product and
 * category revenue figure in the app was gross — top products, brand
 * performance, replenishment revenue, the per-customer product table — while the
 * customer figures beside them were net. A refund-heavy line looked like the
 * best seller in the shop.
 *
 * Woo records refunds at ORDER level, not per line, so there is no exact answer
 * to "how much of this refund was this product". Pro-rating by each line's share
 * of the order's line total is the standard treatment and is the same basis the
 * order-level figures already use: it agrees with `customer_metrics.total_spent`
 * exactly when summed over an order.
 *
 * Two guards matter:
 *  - `NULLIF(..., 0)` on the denominator: an order whose lines sum to zero would
 *    otherwise divide by zero. COALESCE brings the result back to the raw total.
 *  - `GREATEST(..., 0)`: a refund larger than the tracked lines (fees and
 *    shipping are refundable but are not product lines) must floor at zero
 *    rather than turn into negative revenue.
 *
 * The window is partitioned over the query's OWN line rows, so it must be used
 * where those rows are already filtered to the lines being attributed.
 */
export function netLineTotalSql(orderAlias = "o", itemAlias = "i"): string {
  const o = `${orderAlias}.`;
  const i = `${itemAlias}.`;
  return `GREATEST(
    ${i}total::numeric - ${refundExVatSql(orderAlias)}
      * (${i}total::numeric / NULLIF(SUM(${i}total::numeric) OVER (PARTITION BY ${o}id), 0)),
    0
  )`;
}
