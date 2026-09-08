/**
 * How the glossary is organised — organisation ONLY, never the definitions.
 *
 * The text lives in `@/lib/ui/metric-help`, which also feeds every hover tooltip
 * in the app. Reading from it rather than restating it means a tooltip and the
 * glossary can never disagree, and filling a gap there improves both at once.
 *
 * `MetricKey` is `keyof typeof METRIC_HELP`, so a group cannot name a metric that
 * doesn't exist — that becomes a compile error rather than a silently missing row.
 */
import { METRIC_HELP, type MetricKey } from "@/lib/ui/metric-help";

export interface MetricGroup {
  id: string;
  title: string;
  blurb: string;
  keys: MetricKey[];
}

export const METRIC_GROUPS: MetricGroup[] = [
  {
    id: "customers",
    title: "Customers",
    blurb: "How a single customer is described and graded.",
    keys: ["customerName", "orders", "spent", "aov", "rfm", "lifecycle", "recency", "band", "nextOrder", "reorder", "medianCycle"],
  },
  {
    id: "products",
    title: "Products",
    blurb: "What sells, to how many people, and how often they come back for it.",
    keys: ["category", "productName", "brand", "buyers", "repeatBuyers", "repeatRate", "revenue", "revenueExVat"],
  },
  {
    id: "cohorts",
    title: "Cohorts",
    blurb: "Whether customers who arrived together keep buying.",
    keys: ["cohort", "cohortSize", "cohortRevenue", "repeatWindow"],
  },
  {
    id: "headline",
    title: "Headline figures",
    blurb: "The summary numbers on Store Pulse and the dashboards.",
    keys: ["customersKpi", "repeatRateKpi", "dueForReorder", "ordersSynced", "segmentsKpi", "lastSync", "spendPercentiles"],
  },
];

/** Every key that is filed in a group. Used by the test that asserts none is orphaned. */
export function groupedKeys(): MetricKey[] {
  return METRIC_GROUPS.flatMap((g) => g.keys);
}

/** Keys defined in METRIC_HELP but not filed in any group — they would never be
 *  shown in the glossary. Asserted empty by glossary.test.ts. */
export function ungroupedKeys(): string[] {
  const filed = new Set<string>(groupedKeys());
  return Object.keys(METRIC_HELP).filter((k) => !filed.has(k));
}
