import type { Condition, SegmentCriteria } from "./types";
import { callOutcomeLabel } from "@/lib/crm/constants";

const FIELD_LABELS: Record<string, string> = {
  ordersCount: "order count",
  paidOrdersCount: "paid orders",
  totalSpent: "total spent (ex-VAT)",
  aov: "avg order value (ex-VAT)",
  recencyDays: "days since last order",
  frequency365: "orders (last 365d)",
  tenureDays: "tenure (days)",
  avgInterpurchaseDays: "avg interval (days)",
  daysUntilDue: "days until due",
  reorderStatus: "reorder status",
  rfmScore: "RFM score",
  rfmSegment: "RFM segment",
  rScore: "recency score",
  fScore: "frequency score",
  mScore: "monetary score",
  lifecycleStage: "lifecycle stage",
  frequencyBand: "frequency band",
  clv: "lifetime value (ex-VAT)",
  cohortMonth: "cohort month",
  lastOrderAt: "last order date",
  firstOrderAt: "first order date",
  spentInLastDays: "spend in window (ex-VAT)",
  churnRisk: "churn risk (0-100)",
  predictedClv: "predicted value (ex-VAT)",
  healthScore: "health score (0-100)",
  healthStatus: "health",
  reorderConfidence: "reorder date confidence",
};

const OP_LABELS: Record<string, string> = {
  eq: "is",
  ne: "is not",
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
  in: "in",
  not_in: "not in",
  between: "between",
  is_null: "is empty",
  not_null: "is set",
};

function valueText(c: Condition): string {
  const clean = (v: unknown) => String(v ?? "").replace(/_/g, " ");
  if (Array.isArray(c.value)) return c.value.map(clean).join(", ");
  return clean(c.value);
}

function conditionText(c: Condition): string {
  switch (c.field) {
    case "boughtProduct":
      return `bought product #${c.productId}`;
    case "notBoughtProduct":
      return `did NOT buy product #${c.productId}`;
    case "timesBoughtProduct":
      return `bought product #${c.productId} ${OP_LABELS[c.op]} ${valueText(c)} times`;
    case "productDueStatus":
      return `product #${c.productId} reorder ${OP_LABELS[c.op]} ${valueText(c)}`;
    case "boughtCategory":
      return `bought from category #${c.categoryId}`;
    case "notBoughtCategory":
      return `did NOT buy from category #${c.categoryId}`;
    case "spentInLastDays":
      return `spent ${OP_LABELS[c.op]} ${valueText(c)} in last ${c.days ?? "?"} days`;
    case "lastCallOutcome":
      // Spelled out because the negative form is narrower than it reads: it means
      // "we called them and it wasn't X", not "anyone who isn't X".
      return c.op === "ne"
        ? `last logged call was NOT “${callOutcomeLabel(String(c.value))}” (and they have been called)`
        : `last logged call was “${callOutcomeLabel(String(c.value))}”`;
    case "hasTag":
      return `tagged “${c.tag ?? valueText(c)}”`;
    case "notHasTag":
      return `NOT tagged “${c.tag ?? valueText(c)}”`;
    default: {
      const label = FIELD_LABELS[c.field] ?? c.field;
      if (c.op === "is_null" || c.op === "not_null") return `${label} ${OP_LABELS[c.op]}`;
      return `${label} ${OP_LABELS[c.op] ?? c.op} ${valueText(c)}`;
    }
  }
}

export function describeCriteria(criteria: SegmentCriteria): string {
  const parts = (criteria.conditions ?? []).map(conditionText);
  for (const g of criteria.groups ?? []) parts.push(`(${describeCriteria(g)})`);
  if (!parts.length) return "all customers";
  const joiner = criteria.match === "any" ? " OR " : " AND ";
  return parts.join(joiner);
}
