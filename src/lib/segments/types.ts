/**
 * The segment criteria DSL.
 *
 * A segment is a boolean tree over computed customer fields. Most conditions
 * map directly to a column on `customer_metrics`; a few "product-aware" fields
 * (boughtProduct, timesBoughtProduct, spentInLastDays, …) compile to EXISTS
 * subqueries against orders / customer_product_stats. See lib/segments/evaluate.ts.
 */

export type Comparator =
  | "eq"
  | "ne"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "in"
  | "not_in"
  | "between"
  | "is_null"
  | "not_null";

/**
 * THESE TWO ARRAYS ARE THE SOURCE OF TRUTH FOR WHAT THE DSL ACCEPTS.
 *
 * The field list used to be a hand-written type union here AND a hand-copied
 * array AND a hand-copied z.enum in ./schema.ts (whose comment promised it was
 * "kept in sync with types.ts"). It was not: `lastCallOutcome` reached the type,
 * the compiler, the labels and the builder UI, but neither list in schema.ts —
 * so the builder showed a working live count for a Last-call-outcome segment and
 * then the API refused to save it, because /preview does no validation and
 * POST /api/segments does.
 *
 * The type is now DERIVED from the arrays, so there is one place to edit and
 * drift is not expressible. Adding a field here makes it a type error everywhere
 * an exhaustive map is required (evaluate.ts SCALAR is checked by test, the
 * materialize base-table guard's SAMPLE is checked by the compiler).
 */

/** Scalar fields that live directly on customer_metrics. */
export const SCALAR_FIELDS = [
  "ordersCount",
  "paidOrdersCount",
  "totalSpent",
  "aov",
  "recencyDays",
  "frequency365",
  "tenureDays",
  "avgInterpurchaseDays",
  "daysUntilDue",
  "reorderStatus",
  "rfmScore",
  "rfmSegment",
  "rScore",
  "fScore",
  "mScore",
  "lifecycleStage",
  "frequencyBand",
  "clv",
  "cohortMonth",
  "lastOrderAt",
  "firstOrderAt",
  // Nightly model output. Persisted by labelPass() for source='woo' rows only,
  // so manual contacts hold NULL — see the NULL note on ConditionField below.
  "churnRisk", // 0-100, higher = likelier to lapse (null when never ordered)
  "predictedClv", // predicted forward value, ex-VAT (0 when unpredictable, not null)
  "healthScore", // 0-100 composite
  "healthStatus", // the categorical companion: VIP | Healthy | Needs attention | At risk | Churned
  // How much the reorder date is worth acting on: high | medium | low | none.
  // Without this, "reorderStatus is overdue" is the only way to build a
  // follow-up audience — and 72% of the customers it returns sit in bands where
  // that prediction is measured at 32% accurate or worse. Pairing the two lets a
  // segment ask for the overdue customers the app is actually confident about.
  "reorderConfidence",
] as const;

/** Fields that need a product / category / time argument and a subquery. */
export const PARAM_FIELDS = [
  "boughtProduct", // productId — bought it at least once
  "notBoughtProduct", // productId — never bought it
  "timesBoughtProduct", // productId + op/value on count
  "productDueStatus", // productId + value (reorder due status for that product)
  "boughtCategory", // categoryId
  "notBoughtCategory", // categoryId
  "spentInLastDays", // days + op/value on amount spent in window
  "hasTag", // manual tag (tag string) — present
  "notHasTag", // manual tag (tag string) — absent
  "lastCallOutcome", // disposition of the most recent LOGGED call (CALL_OUTCOMES value)
] as const;

export const CONDITION_FIELDS = [...SCALAR_FIELDS, ...PARAM_FIELDS] as const;

export type ScalarField = (typeof SCALAR_FIELDS)[number];
export type ParamField = (typeof PARAM_FIELDS)[number];

/**
 * NULL semantics worth knowing before building an audience: several of these
 * columns are null for contacts that have never ordered, and `ne` compiles to
 * IS DISTINCT FROM while `not_in` deliberately re-includes nulls — both so a
 * "not X" segment doesn't silently drop unknowns. The consequence is that a
 * negative condition on a model field (churnRisk, healthScore, …) matches every
 * manual contact too. Positive comparisons (>=, <, between) exclude them.
 */
export type ConditionField = (typeof CONDITION_FIELDS)[number];

export type ConditionValue =
  | string
  | number
  | boolean
  | Array<string | number>
  | null;

export interface Condition {
  field: ConditionField;
  op: Comparator;
  value?: ConditionValue;
  /** For product-aware fields. */
  productId?: number;
  categoryId?: number;
  /** Rolling window in days (spentInLastDays, etc.). */
  days?: number;
  /** Manual tag (hasTag / notHasTag). */
  tag?: string;
}

export interface SegmentCriteria {
  /** Combine conditions/groups with AND ("all") or OR ("any"). */
  match: "all" | "any";
  conditions: Condition[];
  /** Optional nested groups for mixed AND/OR logic. */
  groups?: SegmentCriteria[];
}
