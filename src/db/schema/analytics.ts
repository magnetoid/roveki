import {
  pgTable,
  integer,
  text,
  numeric,
  index,
  primaryKey,
  serial,
  jsonb,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { money, days, ts, projectScope } from "./_core";

/* ------------------------------------------------------------------ */
/* Computed analytics                                                  */
/* ------------------------------------------------------------------ */

/** One row per unified customer (keyed by normalized email). */
export const customerMetrics = pgTable(
  "customer_metrics",
  {
    ...projectScope(),
    customerKey: text().primaryKey(), // normalized email
    source: text().notNull().default("woo"), // woo (computed from orders) | manual (created in-app)
    email: text(),
    firstName: text(),
    lastName: text(),
    wooCustomerId: integer(),
    ordersCount: integer().notNull().default(0),
    paidOrdersCount: integer().notNull().default(0),
    totalSpent: money().notNull().default("0"),
    aov: money(),
    firstOrderAt: ts(),
    lastOrderAt: ts(),
    recencyDays: integer(),
    frequency365: integer(),
    tenureDays: integer(),
    avgInterpurchaseDays: days(),
    medianInterpurchaseDays: days(),
    predictedNextOrderAt: ts(),
    daysUntilDue: integer(),
    reorderStatus: text(), // overdue | due_soon | coming_up | not_yet | unknown
    /** How much `predicted_next_order_at` is worth believing: high | medium |
     * low | none. Set from the customer's own cycle length and order count by
     * `reorderConfidence()`, whose thresholds come from a backtest of every past
     * order — a quarterly buyer's due date is right ~10% of the time and was
     * being stated as confidently as a weekly clinic's. */
    reorderConfidence: text(),
    rScore: integer(),
    fScore: integer(),
    mScore: integer(),
    rfmScore: text(), // e.g. "545"
    rfmSegment: text(), // Champions, At Risk, ...
    lifecycleStage: text(), // New, Active, At-Risk, Lapsed, Churned
    frequencyBand: text(), // one_time | occasional | regular | frequent_vip
    healthScore: integer(), // 0-100 base health (§12), persisted by recompute
    healthStatus: text(), // VIP | Healthy | Needs attention | At risk | Churned
    clv: money(), // historical ex-VAT spend to date (a copy of total_spent)
    // Predictive layer (SQL heuristics, set by recompute.labelPass):
    predictedClv: money(), // forecast ex-VAT value over the next 12 months
    churnRisk: integer(), // 0-100 = P(lapsed); higher = more likely to stop buying
    cohortMonth: text(), // YYYY-MM of first order
    computedAt: ts().defaultNow(),
  },
  (t) => [
    index().on(t.rfmSegment),
    index().on(t.lifecycleStage),
    index().on(t.frequencyBand),
    index().on(t.reorderStatus),
    index().on(t.lastOrderAt),
    index().on(t.totalSpent),
    index().on(t.cohortMonth),
  ],
);

/** One row per (customer, product): per-product replenishment + frequency. */
export const customerProductStats = pgTable(
  "customer_product_stats",
  {
    ...projectScope(),
    customerKey: text().notNull(),
    productId: integer().notNull(),
    productName: text(),
    timesPurchased: integer().notNull().default(0),
    totalQty: integer().notNull().default(0),
    totalSpent: money().notNull().default("0"),
    firstPurchasedAt: ts(),
    lastPurchasedAt: ts(),
    // Median days between this customer's repeat purchases of this product.
    medianIntervalDays: days(),
    intervalsCount: integer().notNull().default(0),
    predictedNextAt: ts(),
    dueStatus: text(), // overdue | due_soon | coming_up | not_yet | unknown
  },
  (t) => [
    primaryKey({ columns: [t.customerKey, t.productId] }),
    index().on(t.productId),
    index().on(t.dueStatus),
  ],
);

/** One row per product: replenishment cycle stats (revenue ex-VAT). */
export const productReplenishment = pgTable("product_replenishment", {
  ...projectScope(),
  productId: integer().primaryKey(),
  name: text(),
  sku: text(),
  brand: text(),
  buyersCount: integer().notNull().default(0),
  repeatBuyersCount: integer().notNull().default(0),
  unitsSold: integer().notNull().default(0),
  /**
   * Units, pro-rated by each line's share of its order's refund — the basis
   * `revenue` is already on.
   *
   * Margin was `(revenue - cost * units_sold) / revenue`, mixing a NET revenue
   * with a GROSS unit count, so every refunded product read as less profitable
   * than it was: a £1,000 line with £400 refunded and £6/unit cost showed 0%
   * instead of 40%. Keeping both figures lets `units_sold` stay what was
   * actually shipped (what the column means, and what the table shows) while
   * margin is computed from two numbers on the same basis.
   */
  netUnits: numeric({ precision: 14, scale: 4 }).notNull().default("0"),
  revenue: money().notNull().default("0"),
  medianCycleDays: days(),
  p25CycleDays: days(),
  p75CycleDays: days(),
  avgCycleDays: days(),
  /** Number of repeat-purchase intervals behind the median (confidence). */
  intervalsCount: integer().notNull().default(0),
  computedAt: ts().defaultNow(),
});

/** One row per category: replenishment cycle stats (revenue ex-VAT). */
export const categoryReplenishment = pgTable("category_replenishment", {
  ...projectScope(),
  categoryId: integer().primaryKey(),
  name: text(),
  buyersCount: integer().notNull().default(0),
  repeatBuyersCount: integer().notNull().default(0),
  unitsSold: integer().notNull().default(0),
  /** See productReplenishment.netUnits — same basis, same reason. */
  netUnits: numeric({ precision: 14, scale: 4 }).notNull().default("0"),
  revenue: money().notNull().default("0"),
  medianCycleDays: days(),
  p25CycleDays: days(),
  p75CycleDays: days(),
  intervalsCount: integer().notNull().default(0),
  computedAt: ts().defaultNow(),
});

/** One row per first-order month cohort. */
export const cohortRetention = pgTable("cohort_retention", {
  ...projectScope(),
  cohortMonth: text().primaryKey(), // YYYY-MM
  cohortSize: integer().notNull().default(0),
  revenue: money().notNull().default("0"),
  repeat30: integer().notNull().default(0),
  repeat60: integer().notNull().default(0),
  repeat90: integer().notNull().default(0),
  repeat180: integer().notNull().default(0),
  computedAt: ts().defaultNow(),
});

/** Market-basket affinity (bought A -> also bought B). */
export const productAffinity = pgTable(
  "product_affinity",
  {
    ...projectScope(),
    productA: integer().notNull(),
    productB: integer().notNull(),
    productBName: text(),
    pairCount: integer().notNull().default(0),
    support: numeric({ precision: 10, scale: 6 }),
    confidence: numeric({ precision: 10, scale: 6 }),
    lift: numeric({ precision: 10, scale: 4 }),
    computedAt: ts().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.productA, t.productB] }), index().on(t.productA)],
);

/**
 * Every prediction this app has made, and what actually happened next.
 *
 * The app forecasts constantly — a reorder date, a churn risk, a 12-month value
 * — and until this table existed it never once checked itself. That is the same
 * defect as a guard that cannot fail or an alarm that always fires: a claim
 * nothing can falsify carries no information, however carefully it is computed.
 *
 * Two rules hold the design together.
 *
 * 1. **A prediction is logged once per thing it is about, not once per day.**
 *    `anchor` is that thing, and (customer_key, kind, anchor) is UNIQUE — so the
 *    nightly snapshot is idempotent and re-running it is free. For a reorder
 *    date the anchor is the order that started the clock, because
 *    `predicted_next_order_at` only moves when the customer orders; for the
 *    monthly scores it is the month. Without this the table would grow by
 *    28,546 rows a night and re-state the same forecast until it came true.
 *
 * 2. **A prediction that never resolved is still a result.** `outcome` has a
 *    value for "they never ordered at all" and the accuracy read counts it as a
 *    miss. Averaging the error over only the customers who did come back would
 *    score the model exclusively on the cases it got right.
 *
 * Nothing here is derived state: it is an append-only record of what was
 * believed and when, so a recompute can never rewrite its own history.
 */
export const predictionLog = pgTable(
  "prediction_log",
  {
    id: serial().primaryKey(),
    customerKey: text().notNull(),
    kind: text().notNull(), // reorder_date | churn_90d | clv_12m
    /** What this prediction is ABOUT — the idempotency key. See rule 1 above. */
    anchor: text().notNull(),
    /** For reorder_date: the order the cadence clock started from. */
    anchorAt: ts(),
    madeAt: ts().notNull().defaultNow(),
    /** When the prediction becomes judgeable. Never judged before this. */
    dueAt: ts().notNull(),
    predictedDate: ts(), // reorder_date
    predictedNum: numeric({ precision: 14, scale: 4 }), // churn 0-100 | clv money
    /** The inputs the forecast was made from, so a verdict stays explainable
     * years later even after the model changes underneath it. */
    basis: jsonb().notNull().default({}),
    resolvedAt: ts(),
    outcome: text(), // on_time | early | late | no_order | lapsed | active | scored
    actualDate: ts(),
    actualNum: numeric({ precision: 14, scale: 4 }),
    /** Signed miss: days (reorder), percentage points (churn), money (clv). */
    error: numeric({ precision: 14, scale: 4 }),
  },
  (t) => [
    uniqueIndex("prediction_log_anchor_uq").on(t.customerKey, t.kind, t.anchor),
    // The resolver's worklist: unresolved rows that have come due.
    index("prediction_log_due_idx").on(t.kind, t.dueAt),
    // The accuracy read: resolved rows by kind.
    index("prediction_log_resolved_idx").on(t.kind, t.resolvedAt),
    index("prediction_log_customer_idx").on(t.customerKey),
  ],
);

export type PredictionLogRow = typeof predictionLog.$inferSelect;

export type CustomerMetric = typeof customerMetrics.$inferSelect;
export type CustomerProductStat = typeof customerProductStats.$inferSelect;
export type ProductReplenishment = typeof productReplenishment.$inferSelect;
export type CategoryReplenishment = typeof categoryReplenishment.$inferSelect;
