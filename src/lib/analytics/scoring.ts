import type { AnalyticsConfig } from "./config";

const DAY = 86_400_000;

export type ReorderStatus = "overdue" | "due_soon" | "coming_up" | "not_yet" | "unknown";
export type FrequencyBand = "one_time" | "occasional" | "regular" | "frequent_vip";
export type LifecycleStage = "New" | "Active" | "At-Risk" | "Lapsed" | "Churned";

/**
 * Canonical RFM segment matrix indexed by Recency (rows R5→R1) and a combined
 * Frequency+Monetary score (columns FM1→FM5).
 */
const RFM_MATRIX: string[][] = [
  ["New Customers", "Potential Loyalist", "Potential Loyalist", "Loyal Customers", "Champions"], // R5
  ["Promising", "Potential Loyalist", "Loyal Customers", "Loyal Customers", "Champions"], // R4
  ["Needs Attention", "Needs Attention", "Loyal Customers", "Loyal Customers", "Champions"], // R3
  ["Hibernating", "At Risk", "At Risk", "Can't Lose Them", "Can't Lose Them"], // R2
  ["Lost", "Hibernating", "At Risk", "Can't Lose Them", "Can't Lose Them"], // R1
];

const clamp5 = (n: number) => Math.max(1, Math.min(5, Math.round(n)));

export function rfmSegmentFromScores(r: number, f: number, m: number): string {
  const rr = clamp5(r);
  const fm = clamp5((f + m) / 2);
  return RFM_MATRIX[5 - rr][fm - 1];
}

export function frequencyBand(paidOrdersCount: number, cfg: AnalyticsConfig): FrequencyBand {
  if (paidOrdersCount <= 1) return "one_time";
  if (paidOrdersCount <= cfg.occasionalMax) return "occasional";
  if (paidOrdersCount <= cfg.regularMax) return "regular";
  return "frequent_vip";
}

export function lifecycleStage(
  args: { recencyDays: number | null; tenureDays: number | null; paidOrdersCount: number },
  cfg: AnalyticsConfig,
): LifecycleStage {
  const { recencyDays, tenureDays, paidOrdersCount } = args;
  if (tenureDays != null && tenureDays <= cfg.newDays && paidOrdersCount <= 2) return "New";
  if (recencyDays == null) return "Churned";
  if (recencyDays <= cfg.activeDays) return "Active";
  if (recencyDays <= cfg.atRiskDays) return "At-Risk";
  if (recencyDays <= cfg.lapsedDays) return "Lapsed";
  return "Churned";
}

export function predictNextOrder(
  lastOrderAt: Date | null,
  avgIntervalDays: number | null,
): Date | null {
  if (!lastOrderAt || avgIntervalDays == null || !(avgIntervalDays > 0)) return null;
  return new Date(lastOrderAt.getTime() + avgIntervalDays * DAY);
}

export function daysUntilDue(predicted: Date | null, now: Date): number | null {
  if (!predicted) return null;
  return Math.round((predicted.getTime() - now.getTime()) / DAY);
}

export function reorderStatus(
  days: number | null,
  cfg: AnalyticsConfig,
): ReorderStatus {
  if (days == null) return "unknown";
  if (days <= 0) return "overdue";
  if (days <= cfg.reorderDueSoonDays) return "due_soon";
  if (days <= cfg.reorderComingUpDays) return "coming_up";
  return "not_yet";
}

/* --- How much the reorder date is worth believing ------------------------ */

/**
 * The bands a reorder prediction falls into, worst last.
 *
 * These exist because a backtest over all 105,328 past orders (2026-08-08)
 * found that reorder accuracy is driven almost entirely by how OFTEN a customer
 * orders, and barely at all by how steadily they do it:
 *
 *   cycle ≤7d  → 80.8% on time (typical miss 2.8 days)
 *   cycle ≤14d → 61.2%          (5.5 days)
 *   cycle ≤30d → 32.0%          (11.1 days)
 *   cycle ≤60d → 20.1%          (23.7 days)
 *   cycle >120d→  9.9%          (median miss 126 days)
 *
 * That last row is the reason this exists. The app was stating a due date for a
 * quarterly buyer in exactly the same voice as for a clinic that orders every
 * week, and typically missing by four months. Note it is not an artefact of the
 * tolerance band, which scales with the cycle: a 200-day reorderer is judged
 * against ±50 days and still misses.
 *
 * Order count matters too — with one observed gap the hit rate is 26.7%, rising
 * monotonically to 66.4% at ten or more — so a band requires both.
 *
 * DELIBERATELY NO HIT RATE IS STORED HERE. It would be a hand-copied number
 * that silently goes stale as the store changes, which is the defect this
 * codebase keeps finding. `backtestReorder()` buckets its replay with THIS
 * function and reports the rate it actually measures, so the figure shown to a
 * human is always derived from current data. A test asserts the two use the
 * same function so they cannot drift apart.
 */
export const REORDER_CONFIDENCES = ["high", "medium", "low", "none"] as const;
export type ReorderConfidence = (typeof REORDER_CONFIDENCES)[number];

/** Gaps between orders — what the median is actually computed from. */
const gapsFrom = (paidOrdersCount: number) => Math.max(0, paidOrdersCount - 1);

/**
 * How much to trust this customer's predicted reorder date.
 *
 * `none` means there is no prediction at all, and is distinct from `low`: one is
 * "we are not saying", the other is "we are saying, badly". Collapsing them
 * would let a missing prediction read as a confident one, which is the failure
 * mode this whole area keeps producing.
 */
export function reorderConfidence(
  medianIntervalDays: number | null,
  paidOrdersCount: number,
): ReorderConfidence {
  if (medianIntervalDays == null || !(medianIntervalDays > 0)) return "none";
  const gaps = gapsFrom(paidOrdersCount);
  if (gaps < 1) return "none";
  if (medianIntervalDays <= 14 && gaps >= 3) return "high";
  if (medianIntervalDays <= 30 && gaps >= 2) return "medium";
  return "low";
}

// --- Predictive layer (§4.1/§4.2): forward-looking churn risk + CLV ---
//
// Explainable heuristics, no ML: churn is inferred from how overdue a customer
// is against their OWN reorder cadence; predicted CLV is the expected number of
// orders in the next 12 months (dampened by survival probability) times their
// average order value. Both are computed in recompute.labelPass and persisted.

/** Survival-curve steepness: at ~1 cycle overdue P(active)≈0.67, at ~3 cycles
 * ≈0.30. Tuned so "one cycle late" is mild and "3+ cycles late" is high risk. */
const CHURN_DECAY_K = 0.4;
/** Cap on the inferred annual order rate, so a tiny median interval can't
 * project an absurd number of future orders. */
const MAX_ANNUAL_ORDERS = 24;

/**
 * Probability a customer is still "active" (will buy again), in (0, 1].
 * With a reliable median interval it decays once they pass ~1 cycle overdue;
 * without one (one-timers / too few orders) it decays against the lapsed
 * horizon. Returns null when recency is unknown (effectively never ordered).
 */
export function survivalProbability(
  recencyDays: number | null,
  medianIntervalDays: number | null,
  cfg: AnalyticsConfig,
): number | null {
  if (recencyDays == null) return null;
  const rec = Math.max(0, recencyDays);
  if (medianIntervalDays != null && medianIntervalDays > 0) {
    const overdue = rec / medianIntervalDays;
    return Math.exp(-CHURN_DECAY_K * Math.max(0, overdue - 1));
  }
  const horizon = cfg.lapsedDays > 0 ? cfg.lapsedDays : 365;
  return Math.exp(-rec / horizon);
}

/** Churn/at-risk score 0–100 (= P(lapsed) × 100). Null when survival is null. */
export function churnRiskScore(pActive: number | null): number | null {
  if (pActive == null) return null;
  return Math.max(0, Math.min(100, Math.round((1 - pActive) * 100)));
}

/**
 * Forecast ex-VAT value over the next 12 months:
 *   expected_orders_12m = annual_order_rate × P(active)
 *   predicted_clv       = expected_orders_12m × avg_order_value
 * The annual rate uses the customer's cadence (365 / median, capped) when known,
 * else their observed last-365-day order count. Ex-VAT, to match total_spent/aov.
 * Returns 0 (not null) when there is no basis, so it sorts sensibly.
 */
export function predictedClv(
  pActive: number | null,
  medianIntervalDays: number | null,
  frequency365: number | null,
  aov: number | null,
): number {
  if (pActive == null || aov == null || !(aov > 0)) return 0;
  const annualRate =
    medianIntervalDays != null && medianIntervalDays > 0
      ? Math.min(365 / medianIntervalDays, MAX_ANNUAL_ORDERS)
      : Math.max(0, frequency365 ?? 0);
  const expectedOrders = annualRate * pActive;
  return Math.round(expectedOrders * aov * 100) / 100;
}

// --- Customer health score (§12) ---
/** The health bands, in order. Exported as a value so the segment builder can
 * offer them without hand-copying the union (which is how the DSL's field list
 * drifted). `healthStatusOf` must only ever return one of these. */
export const HEALTH_STATUSES = ["VIP", "Healthy", "Needs attention", "At risk", "Churned"] as const;
export type HealthStatus = (typeof HEALTH_STATUSES)[number];
export interface HealthResult {
  score: number;
  status: HealthStatus;
}

/** Raw base health from RFM (0-15 → 0-100) minus an overdue-reorder penalty. Pre-clamp. */
export function healthBaseScore(rScore: number, fScore: number, mScore: number, reorderStatus: string): number {
  let score = Math.round(((rScore + fScore + mScore) / 15) * 100);
  if (reorderStatus === "overdue") score -= 15;
  return score;
}

/** Status band for a clamped 0-100 score, with a VIP override for top customers. */
export function healthStatusOf(score: number, rfmSegment: string | null, frequencyBand: string | null): HealthStatus {
  let status: HealthStatus;
  if (score >= 75) status = "Healthy";
  else if (score >= 50) status = "Needs attention";
  else if (score >= 25) status = "At risk";
  else status = "Churned";
  if (score >= 60 && (rfmSegment === "Champions" || frequencyBand === "frequent_vip")) status = "VIP";
  return status;
}

/** Persisted base health (no per-view extras): clamp(base) + status. Used by recompute. */
export function baseHealth(a: {
  rScore: number;
  fScore: number;
  mScore: number;
  reorderStatus: string;
  rfmSegment: string | null;
  frequencyBand: string | null;
}): HealthResult {
  const score = Math.max(0, Math.min(100, healthBaseScore(a.rScore, a.fScore, a.mScore, a.reorderStatus)));
  return { score, status: healthStatusOf(score, a.rfmSegment, a.frequencyBand) };
}

/**
 * Engagement adjustment for health (§12), from Omnisend status + recency.
 * Returns a signed pre-clamp delta. Behaviour-preserving: returns 0 when there
 * is no Omnisend row (status == null) so unsynced customers are unaffected.
 *
 * Uses `omnisendUpdatedAt` (last Omnisend activity), NOT `syncedAt` (our fetch).
 */
export function engagementHealthAdjustment(arg: {
  status: string | null;
  omnisendUpdatedAt: string | Date | null;
  now?: Date;
}): number {
  if (arg.status == null) return 0; // no row → no change
  if (arg.status === "unsubscribed") return -12;
  if (arg.omnisendUpdatedAt == null) return 0; // subscribed, unknown recency → neutral
  const now = arg.now ?? new Date();
  const updated = new Date(arg.omnisendUpdatedAt);
  if (Number.isNaN(updated.getTime())) return 0;
  const days = (now.getTime() - updated.getTime()) / DAY;
  if (days <= 30) return 5; // recently active
  if (days >= 120) return -5; // gone quiet
  return 0;
}
