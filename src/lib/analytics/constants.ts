/**
 * Analytics vocabulary — the allowed values for a customer's lifecycle stage,
 * buying frequency, RFM segment and reorder status.
 *
 * These live apart from queries.ts because both sides of the wire need them:
 * the SQL that assigns them, and the filter/segment UI that offers them as
 * choices. Kept in queries.ts, a client component picking up four string arrays
 * dragged the whole analytics engine into the browser bundle — queries.ts ->
 * recompute.ts -> woo/sync.ts and everything those reach, which eventually
 * included a Node-only push library and broke the build outright.
 *
 * So the rule this file exists to enforce: nothing here may import anything.
 * Pure data only.
 */
export const LIFECYCLE_STAGES = ["New", "Active", "At-Risk", "Lapsed", "Churned"] as const;
export const FREQUENCY_BANDS = ["one_time", "occasional", "regular", "frequent_vip"] as const;
export const RFM_SEGMENTS = [
  "Champions",
  "Loyal Customers",
  "Potential Loyalist",
  "Promising",
  "New Customers",
  "Needs Attention",
  "At Risk",
  "Can't Lose Them",
  "Hibernating",
  "Lost",
] as const;
export const REORDER_STATUSES = ["overdue", "due_soon", "coming_up", "not_yet", "unknown"] as const;
