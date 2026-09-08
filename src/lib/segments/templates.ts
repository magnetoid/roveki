import { getClient } from "@/db";
import type { SegmentCriteria } from "./types";

export interface TemplateDef {
  slug: string;
  name: string;
  description: string;
  category: string;
  criteria: SegmentCriteria;
  pushEvent?: string;
}

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

const one = (
  field: SegmentCriteria["conditions"][number]["field"],
  op: SegmentCriteria["conditions"][number]["op"],
  value: SegmentCriteria["conditions"][number]["value"],
): SegmentCriteria => ({ match: "all", conditions: [{ field, op, value }] });

export const STATIC_TEMPLATES: TemplateDef[] = [
  // ---- RFM ----
  { slug: "rfm-champions", name: "Champions", description: "Recent, frequent, high-spend — your best customers.", category: "rfm", criteria: one("rfmSegment", "eq", "Champions") },
  { slug: "rfm-loyal", name: "Loyal Customers", description: "Buy often and recently.", category: "rfm", criteria: one("rfmSegment", "eq", "Loyal Customers") },
  { slug: "rfm-potential-loyalist", name: "Potential Loyalists", description: "Recent buyers with growing frequency.", category: "rfm", criteria: one("rfmSegment", "eq", "Potential Loyalist") },
  { slug: "rfm-at-risk", name: "At Risk", description: "Used to buy often, but haven't recently.", category: "rfm", criteria: one("rfmSegment", "eq", "At Risk"), pushEvent: "winback" },
  { slug: "rfm-cant-lose", name: "Can't Lose Them", description: "High-value customers slipping away.", category: "rfm", criteria: one("rfmSegment", "eq", "Can't Lose Them"), pushEvent: "winback" },
  { slug: "rfm-hibernating", name: "Hibernating", description: "Low recency, low frequency.", category: "rfm", criteria: one("rfmSegment", "eq", "Hibernating") },
  { slug: "rfm-lost", name: "Lost", description: "Lowest recency, frequency and spend.", category: "rfm", criteria: one("rfmSegment", "eq", "Lost") },

  // ---- Lifecycle ----
  { slug: "life-new", name: "New customers", description: "First purchase within the last 30 days.", category: "lifecycle", criteria: one("lifecycleStage", "eq", "New") },
  { slug: "life-active", name: "Active", description: "Purchased recently.", category: "lifecycle", criteria: one("lifecycleStage", "eq", "Active") },
  { slug: "life-at-risk", name: "At-risk (lifecycle)", description: "Recency 90–180 days.", category: "lifecycle", criteria: one("lifecycleStage", "eq", "At-Risk") },
  { slug: "life-lapsed", name: "Lapsed", description: "Recency 180–365 days.", category: "lifecycle", criteria: one("lifecycleStage", "eq", "Lapsed"), pushEvent: "winback" },
  { slug: "life-churned", name: "Churned", description: "No purchase in over a year.", category: "lifecycle", criteria: one("lifecycleStage", "eq", "Churned") },

  // ---- Frequency bands ----
  { slug: "freq-one-time", name: "One-time buyers", description: "Exactly one paid order.", category: "frequency", criteria: one("frequencyBand", "eq", "one_time") },
  { slug: "freq-occasional", name: "Occasional purchasers", description: "2–3 paid orders.", category: "frequency", criteria: one("frequencyBand", "eq", "occasional") },
  { slug: "freq-regular", name: "Regular purchasers", description: "4–8 paid orders.", category: "frequency", criteria: one("frequencyBand", "eq", "regular") },
  { slug: "freq-vip", name: "Frequent / VIP", description: "9+ paid orders.", category: "frequency", criteria: one("frequencyBand", "eq", "frequent_vip") },

  // ---- Replenishment ----
  { slug: "replenish-due-soon", name: "Due to reorder (soon)", description: "Predicted next order within ~2 weeks.", category: "replenishment", criteria: one("reorderStatus", "in", ["due_soon", "coming_up"]), pushEvent: "replenishment_due" },
  { slug: "replenish-overdue", name: "Overdue / win-back", description: "Past their predicted reorder date.", category: "replenishment", criteria: one("reorderStatus", "eq", "overdue"), pushEvent: "replenishment_due" },

  // ---- Value ----
  {
    slug: "value-vip",
    name: "High value (VIP)",
    description: "Top-tier frequency or lifetime value ≥ 1000.",
    category: "value",
    criteria: { match: "any", conditions: [{ field: "frequencyBand", op: "eq", value: "frequent_vip" }, { field: "clv", op: "gte", value: 1000 }] },
  },
  {
    slug: "value-big-spenders-90d",
    name: "Big spenders (last 90 days)",
    description: "Spent more than 300 in the last 90 days.",
    category: "value",
    criteria: { match: "all", conditions: [{ field: "spentInLastDays", op: "gt", value: 300, days: 90 }] },
  },

  // ---- The nightly model ----
  // Thresholds only, never a negative condition: these columns are null for
  // anyone the model has not scored, and `ne`/`not_in` deliberately keep nulls,
  // so a negative template would quietly enrol the entire manual contact book.
  {
    slug: "model-revenue-at-risk",
    name: "Revenue at risk",
    description: "Predicted to be worth £500+ and likely to stop buying — the list to work first.",
    category: "value",
    criteria: {
      match: "all",
      conditions: [
        { field: "predictedClv", op: "gte", value: 500 },
        { field: "churnRisk", op: "gte", value: 70 },
      ],
    },
    pushEvent: "winback",
  },
  {
    slug: "model-health-at-risk",
    name: "Health: at risk",
    description: "Scored At risk by the nightly health model.",
    category: "lifecycle",
    criteria: one("healthStatus", "eq", "At risk"),
    pushEvent: "winback",
  },
];

/** Build per-product segments for the top products by buyer count. */
export async function generateProductTemplates(limit = 5): Promise<TemplateDef[]> {
  const { rows } = await getClient().query<{ product_id: number; name: string | null }>(
    // product_id > 0 excludes WooCommerce's 0 sentinel for deleted/custom line
    // items, which would otherwise mint phantom "Product 0" segments.
    `SELECT product_id, name FROM product_replenishment WHERE product_id > 0 ORDER BY buyers_count DESC LIMIT ${Math.max(1, Math.floor(limit))}`,
  );
  const out: TemplateDef[] = [];
  for (const r of rows) {
    const nm = r.name ?? `Product ${r.product_id}`;
    const base = `${slugify(nm)}-${r.product_id}`;
    out.push({
      slug: `product-buyers-${base}`,
      name: `Buyers of ${nm}`,
      description: `Customers who have purchased ${nm}.`,
      category: "product",
      criteria: { match: "all", conditions: [{ field: "boughtProduct", op: "eq", productId: r.product_id }] },
    });
    out.push({
      slug: `product-repeat-${base}`,
      name: `Repeat buyers of ${nm}`,
      description: `Bought ${nm} two or more times.`,
      category: "product",
      criteria: { match: "all", conditions: [{ field: "timesBoughtProduct", op: "gte", value: 2, productId: r.product_id }] },
    });
    out.push({
      slug: `product-due-${base}`,
      name: `Due to reorder ${nm}`,
      description: `Predicted due or overdue for ${nm}.`,
      category: "product",
      criteria: { match: "all", conditions: [{ field: "productDueStatus", op: "in", value: ["overdue", "due_soon"], productId: r.product_id }] },
      pushEvent: "replenishment_due",
    });
  }
  return out;
}
