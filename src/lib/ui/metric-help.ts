/**
 * Short, plain-language explanations shown on hover for each metric/column.
 *
 * ALSO the source of the glossary in the in-app guides (/help/reference/glossary),
 * which reads this object rather than restating it — so a tooltip and the
 * glossary can never disagree, and filling a gap here improves both at once.
 *
 * `as const` rather than `Record<string, string>`: the glossary groups these keys
 * by hand, and a typo in that grouping should be a compile error rather than a
 * silently missing definition.
 */
export const METRIC_HELP = {
  // ---- Customers / shared ----
  customerName:
    "The customer, identified by email. Guest and registered orders are merged by email into one customer.",
  // `orders_count` is COALESCE(orders_all, paid_orders_count) in recompute — it
  // counts EVERY order on file, not just the paid ones. This said "paid orders"
  // and so disagreed with the number beside it for anyone with a cancelled or
  // refunded order; the column is prominent enough now that the gap would show.
  orders:
    "Every order on file for this customer, whatever its status. Spend, band and reorder timing count only the paid ones (completed or processing).",
  spent:
    "Total the customer has spent, ex-VAT — the sum of line-item totals before tax (excludes shipping & tax).",
  rfm: "RFM segment — a grade from Recency (how recently they bought), Frequency (how often) and Monetary (how much). E.g. Champions, At Risk, Lost.",
  lifecycle:
    "Where the customer is in their journey, based on how long since their last order: New, Active, At-Risk, Lapsed, Churned.",
  recency:
    "How long since the customer's last paid order — shown as a date on the contacts list and as a day count elsewhere. The 'R' in RFM and the strongest predictor of buying again.",
  band: "Frequency band by paid order count: one-time, occasional (2–3), regular (4–8), or frequent/VIP (9+).",
  nextOrder:
    "Predicted date of the next order = last order + the customer's median gap between orders. Blank for one-time buyers (no interval yet).",
  reorder:
    "How far the customer is from their own predicted reorder date — overdue, due now, or due in N days — based on their own typical cadence. Reads 'not enough data' until they have at least two paid orders with a steady gap between them.",

  // ---- Products / categories ----
  category: "Product category from WooCommerce.",
  productName:
    "The product, grouped by its stable WooCommerce id (so renames don't split the data). SKU is shown beneath the name.",
  brand: "Product brand, captured from WooCommerce when available.",
  buyers: "Number of distinct customers who bought this — one order counts as one purchase event.",
  repeatBuyers: "Customers who bought this item 2+ times — the basis for its reorder cycle.",
  repeatRate: "Share of a category's buyers who purchased from it more than once.",
  revenue: "Revenue from this item/category, ex-VAT (line-item totals before tax).",
  medianCycle:
    "The reorder/purchase cycle: typical days between repeat purchases of this item (median of the gaps across all repeat buyers). 'n' = how many gaps back it (confidence — small n is a guess); IQR = the middle-50% range. Drives replenishment timing.",

  // ---- Cohorts ----
  cohort:
    "The month of the customer's first order. Everyone who first bought in that month forms one cohort.",
  cohortSize: "Number of customers whose first order was in this month.",
  cohortRevenue: "Lifetime revenue to date from this cohort, ex-VAT.",
  repeatWindow:
    "Share of the cohort that placed a repeat order within this many days of their first order. Higher = better onboarding/retention.",

  // ---- Overview KPIs ----
  revenueExVat: "Total revenue across all customers, ex-VAT (line-item totals before tax).",
  aov: "Average order value, ex-VAT = total revenue ÷ number of paid orders.",
  customersKpi: "Number of unique paying customers (guest + registered, merged by email).",
  repeatRateKpi: "Share of customers with 2 or more paid orders.",
  dueForReorder:
    "Customers predicted to be overdue or due soon for a repeat order — your replenishment targets.",
  ordersSynced: "Number of orders pulled from WooCommerce into the local database.",
  segmentsKpi: "Number of segments defined (prebuilt templates + custom).",
  lastSync: "When data was last pulled from WooCommerce and recomputed.",
  spendPercentiles:
    "Where customers sit by lifetime spend, ex-VAT: p50 is the median; p80 means the top 20% spend above it; p90 the top 10%.",
} as const;

/** Every metric this app can explain. Used by the glossary to group the keys
 * without being able to name one that doesn't exist. */
export type MetricKey = keyof typeof METRIC_HELP;
