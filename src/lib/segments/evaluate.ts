import { getClient } from "@/db";
import { defaultAnalyticsConfig, refundExVatSql } from "@/lib/analytics/config";
import { foldedCk } from "@/lib/analytics/recompute";
import type { Comparator, Condition, SegmentCriteria } from "./types";

const PAID = defaultAnalyticsConfig.paidStatuses
  .map((s) => `'${s.replace(/[^a-z0-9_-]/gi, "")}'`)
  .join(", ");

type ColType = "int" | "num" | "text" | "ts";

const SCALAR: Record<string, { col: string; type: ColType }> = {
  ordersCount: { col: "m.orders_count", type: "int" },
  paidOrdersCount: { col: "m.paid_orders_count", type: "int" },
  totalSpent: { col: "m.total_spent", type: "num" },
  aov: { col: "m.aov", type: "num" },
  recencyDays: { col: "m.recency_days", type: "int" },
  frequency365: { col: "m.frequency365", type: "int" },
  tenureDays: { col: "m.tenure_days", type: "int" },
  avgInterpurchaseDays: { col: "m.avg_interpurchase_days", type: "num" },
  daysUntilDue: { col: "m.days_until_due", type: "int" },
  reorderStatus: { col: "m.reorder_status", type: "text" },
  rfmScore: { col: "m.rfm_score", type: "text" },
  rfmSegment: { col: "m.rfm_segment", type: "text" },
  rScore: { col: "m.r_score", type: "int" },
  fScore: { col: "m.f_score", type: "int" },
  mScore: { col: "m.m_score", type: "int" },
  lifecycleStage: { col: "m.lifecycle_stage", type: "text" },
  frequencyBand: { col: "m.frequency_band", type: "text" },
  clv: { col: "m.clv", type: "num" },
  cohortMonth: { col: "m.cohort_month", type: "text" },
  lastOrderAt: { col: "m.last_order_at", type: "ts" },
  firstOrderAt: { col: "m.first_order_at", type: "ts" },
  // Nightly model output — computed by labelPass() and, until now, reachable
  // from no segment, campaign audience or automation trigger.
  churnRisk: { col: "m.churn_risk", type: "int" },
  predictedClv: { col: "m.predicted_clv", type: "num" },
  healthScore: { col: "m.health_score", type: "int" },
  healthStatus: { col: "m.health_status", type: "text" },
  reorderConfidence: { col: "m.reorder_confidence", type: "text" },
};

function castFor(type: ColType): string {
  return type === "int" ? "::int" : type === "num" ? "::numeric" : type === "ts" ? "::timestamptz" : "";
}

class Params {
  values: unknown[] = [];
  add(v: unknown): string {
    this.values.push(v);
    return `$${this.values.length}`;
  }
}

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null ? [] : [v]);

// `ne` uses IS DISTINCT FROM so a NULL column counts as "not equal" — plain <>
// silently drops NULL rows from "not X" segments.
const BIN: Record<string, string> = { eq: "=", ne: "IS DISTINCT FROM", gt: ">", gte: ">=", lt: "<", lte: "<=" };

/** Render a comparison `lhs <op> value` accumulating params. */
function cmp(op: Comparator, lhs: string, p: Params, value: unknown, cast: string): string {
  switch (op) {
    case "is_null":
      return `${lhs} IS NULL`;
    case "not_null":
      return `${lhs} IS NOT NULL`;
    case "in": {
      const arr = asArray(value);
      if (!arr.length) return "false";
      return `${lhs} IN (${arr.map((v) => p.add(v) + cast).join(", ")})`;
    }
    case "not_in": {
      const arr = asArray(value);
      // Empty list fails CLOSED, same as `in`. "Not in []" is vacuously true,
      // but the only way it occurs in practice is a half-built condition — and
      // vacuous truth here means selecting the ENTIRE customer base, which is
      // exactly the blast radius the fail-closed rules exist to stop.
      if (!arr.length) return "false";
      // Keep NULL rows: SQL NOT IN drops them (NULL <> x is unknown), but a
      // "not one of X" segment should include customers with no value at all.
      return `(${lhs} IS NULL OR ${lhs} NOT IN (${arr.map((v) => p.add(v) + cast).join(", ")}))`;
    }
    case "between": {
      const [a, b] = asArray(value);
      return `${lhs} BETWEEN ${p.add(a)}${cast} AND ${p.add(b)}${cast}`;
    }
    default:
      return `${lhs} ${BIN[op] ?? "="} ${p.add(value)}${cast}`;
  }
}

/**
 * Would a spend of ZERO satisfy this comparison?
 *
 * `spentInLastDays` matches against a set of customers who HAVE orders in the
 * window, which is the only shape Postgres will evaluate once rather than once
 * per customer. Everyone else is simply absent from that set — but their spend
 * is not unknown, it is zero, and the previous (correlated) form said so with
 * COALESCE(...,0). This decides whether to add them back, using the threshold
 * that is already known at build time.
 *
 * Getting this wrong is silent and large: "spent under £300 in 90 days" would
 * drop everyone who bought nothing at all, which is most of the customer base.
 */
function zeroSatisfies(op: Comparator, value: unknown): boolean {
  const n = Number(value);
  switch (op) {
    case "eq":
      return n === 0;
    case "ne":
      return n !== 0;
    case "gt":
      return 0 > n;
    case "gte":
      return 0 >= n;
    case "lt":
      return 0 < n;
    case "lte":
      return 0 <= n;
    case "in":
      return asArray(value).some((v) => Number(v) === 0);
    case "not_in":
      return !asArray(value).some((v) => Number(v) === 0);
    case "between": {
      const [a, b] = asArray(value).map(Number);
      return 0 >= a && 0 <= b;
    }
    // The summed expression is never NULL — a grouped SUM over at least one row,
    // wrapped in GREATEST — so zero is "not null" and never "is null".
    case "is_null":
      return false;
    case "not_null":
      return true;
    default:
      return false;
  }
}

function existsProduct(p: Params, productId: number | undefined, extra = ""): string {
  return `EXISTS (SELECT 1 FROM customer_product_stats s WHERE s.customer_key = m.customer_key AND s.product_id = ${p.add(productId)}::int${extra})`;
}

const tagOf = (c: Condition): string => String(c.tag ?? c.value ?? "").trim();

/** Ops that compare against `value`. `is_null`/`not_null` are complete without one. */
const VALUE_OPS = new Set<Comparator>(["eq", "ne", "gt", "gte", "lt", "lte", "in", "not_in", "between"]);

/**
 * Does this condition carry the `value` its operator compares against?
 *
 * An ABSENT value is incomplete; an EXPLICIT null is a deliberate "compare to
 * NULL" (e.g. `ne: null` → IS DISTINCT FROM NULL → "is not null"), so the two
 * must not be conflated — zod strips absent optional keys, so `undefined` really
 * does mean "not supplied".
 *
 * Without this, `{field:"lifecycleStage", op:"ne"}` renders `IS DISTINCT FROM
 * NULL` → TRUE for every populated row, and `{op:"not_in"}` renders `true` — so a
 * half-built scalar condition selected the ENTIRE base exactly like the negated
 * tag/product forms did.
 */
const valueOk = (c: Condition): boolean => !VALUE_OPS.has(c.op) || c.value !== undefined;

/**
 * Is a parameterised condition COMPLETE — i.e. does it carry the parameter it
 * needs to mean anything?
 *
 * Every field whose meaning depends on a parameter MUST appear here. The schema
 * makes productId/categoryId/days/tag all optional and never ties them to a
 * field, so an incomplete condition reaches the SQL builder and binds NULL (or a
 * zero-length window). In the NEGATED forms that inverts catastrophically:
 * `NOT EXISTS (... ct.tag = NULL)` is TRUE for EVERY row, so an unfinished
 * condition selects the ENTIRE customer base — and the caller then mass-mails it
 * or mass-tags it in Omnisend.
 *
 * This is a MAP, not an if-chain, on purpose: the first version of this guard
 * covered only productId/categoryId and silently left `notHasTag` and
 * `spentInLastDays` selecting everyone. A table forces each new parameterised
 * field to state its requirement, and the test iterates the exported field list so
 * a field added without an entry here is caught rather than trusted.
 */
const COMPLETE: Partial<Record<Condition["field"], (c: Condition) => boolean>> = {
  // These EXISTS forms key off the id alone and ignore `value`.
  boughtProduct: (c) => c.productId != null,
  notBoughtProduct: (c) => c.productId != null,
  boughtCategory: (c) => c.categoryId != null,
  notBoughtCategory: (c) => c.categoryId != null,
  // These compare `value` inside the EXISTS, so they need both.
  timesBoughtProduct: (c) => c.productId != null && valueOk(c),
  productDueStatus: (c) => c.productId != null && valueOk(c),
  // "" is not nullish, so `c.tag ?? c.value` happily yields an empty tag.
  hasTag: (c) => tagOf(c) !== "",
  notHasTag: (c) => tagOf(c) !== "",
  // days omitted → `interval '0 days'` → a zero-length window → the sum is 0 for
  // essentially everyone, so `lt`/`lte`/`ne` then match the whole base.
  spentInLastDays: (c) => Number.isFinite(Number(c.days)) && Number(c.days) > 0 && valueOk(c),
};

function conditionSql(c: Condition, p: Params): string {
  // Fail closed: an incomplete condition matches NO ONE, never everyone.
  const isComplete = COMPLETE[c.field];
  if (isComplete) {
    if (!isComplete(c)) return "false";
  } else if (!valueOk(c)) {
    // Scalar fields (the default branch below) all compare against `value`.
    return "false";
  }
  switch (c.field) {
    case "boughtProduct":
      return existsProduct(p, c.productId);
    case "notBoughtProduct":
      return `NOT ${existsProduct(p, c.productId)}`;
    case "timesBoughtProduct":
      return existsProduct(p, c.productId, ` AND ${cmp(c.op, "s.times_purchased", p, c.value, "::int")}`);
    case "productDueStatus":
      return existsProduct(p, c.productId, ` AND ${cmp(c.op, "s.due_status", p, c.value, "")}`);
    case "boughtCategory":
      return `EXISTS (SELECT 1 FROM customer_product_stats s JOIN woo_product_categories pc ON pc.product_id = s.product_id WHERE s.customer_key = m.customer_key AND pc.category_id = ${p.add(c.categoryId)}::int)`;
    case "notBoughtCategory":
      return `NOT EXISTS (SELECT 1 FROM customer_product_stats s JOIN woo_product_categories pc ON pc.product_id = s.product_id WHERE s.customer_key = m.customer_key AND pc.category_id = ${p.add(c.categoryId)}::int)`;
    case "spentInLastDays": {
      const days = Math.max(0, Math.floor(Number(c.days) || 0));
      // Ex-VAT line-item spend NET of partial refunds, matching how
      // customer_metrics.total_spent is computed (REFUND_EXVAT_SQL there) — a
      // "spent ≥ £500 recently" segment must not keep counting money that went
      // back. The refund expression sits in the order-only scope because
      // woo_order_items also has a `total` column (ambiguous in a join).
      //
      // Matched on the FOLDED key, like every other derived figure. m.customer_key
      // is the surviving key after a merge, but the mirror keeps importing the
      // merged-away customer's orders under their old email forever — so a plain
      // equality found none of them. A customer whose recent spend is entirely
      // under the old key scored £0 here and silently dropped out of every
      // spend-window segment, while their profile header showed the full amount.
      //
      // AGGREGATED ONCE, then matched — not evaluated per customer.
      //
      // This used to be a scalar subquery correlated on m.customer_key, so
      // Postgres ran it once per row of customer_metrics: ~33k executions, each
      // scanning the window's orders and, per order, a nested sum over its line
      // items. Measured on production it did not finish inside 30s for
      // "> £300 / 90 days", and 177s for the "< £300" direction. That is what
      // took out every page calling listSegments() — the contact record, the
      // automation and campaign builders, the product page and the export page —
      // because those count every segment live.
      //
      // Grouping the window once and matching against the result is the same
      // arithmetic (same folded key, same paid statuses, same ex-VAT refund
      // deduction) and runs in ~300-400ms. Verified equal, not assumed: over 300
      // customers with recent orders both forms returned identical totals to four
      // decimal places, and the rewritten "< £300" count is 30953 — exactly what
      // the 177-second original produced.
      const window = `SELECT ${foldedCk("o.email_normalized")} AS ck,
             SUM(GREATEST(COALESCE(it.items_total, 0) - (${refundExVatSql("o")}), 0)) AS spent
        FROM woo_orders o
        LEFT JOIN LATERAL (
          SELECT COALESCE(SUM(i.total::numeric), 0) AS items_total
            FROM woo_order_items i WHERE i.order_id = o.id
        ) it ON true
       WHERE o.status IN (${PAID}) AND o.date_created >= now() - interval '${days} days'
       GROUP BY 1`;
      const inSet = `m.customer_key IN (SELECT ck FROM (${window}) s WHERE ${cmp(c.op, "s.spent", p, c.value, "::numeric")})`;
      // A customer with NO orders in the window has spent zero, and the old
      // scalar form said so via COALESCE(...,0). A set membership test cannot —
      // they are simply absent — so "spent < £300" would have quietly stopped
      // matching everyone who bought nothing, which is most of the book. Add them
      // back exactly when zero satisfies the comparison; the threshold is known
      // here, so this is decided at compile time rather than per row.
      return zeroSatisfies(c.op, c.value)
        ? `(${inSet} OR m.customer_key NOT IN (SELECT ck FROM (${window}) s WHERE ck IS NOT NULL))`
        : inSet;
    }
    case "lastCallOutcome": {
      // The disposition of the MOST RECENT logged call — "who did we last leave a
      // voicemail for" is the call list a rep actually works from.
      //
      // `outcome IS NOT NULL` separates a call somebody dispositioned from a raw
      // Twilio leg: both are channel='call' rows, only the logged one carries a
      // verdict. Without it an undispositioned leg would mask the real outcome
      // underneath it.
      //
      // Not folded through customer_aliases, unlike spentInLastDays. That fold
      // exists because the Woo mirror re-imports orders under a merged-away email
      // forever; messages are written in-app and move with the merge, so plain
      // equality is right — same as hasTag.
      const sub = `(SELECT mm.outcome FROM messages mm
        WHERE mm.customer_key = m.customer_key AND mm.channel = 'call' AND mm.outcome IS NOT NULL
        ORDER BY mm.created_at DESC LIMIT 1)`;
      // `ne` renders IS DISTINCT FROM so that a NULL counts as "not equal" — the
      // right call for a column that exists but is empty, and the wrong one here,
      // where NULL means nobody has ever called this contact. Left alone, "last
      // call was not a voicemail" returns the entire address book instead of the
      // people who were actually called. Requiring a call to exist keeps both
      // directions about contacts with a call history.
      return c.op === "ne"
        ? `(${sub} IS NOT NULL AND ${cmp(c.op, sub, p, c.value, "")})`
        : cmp(c.op, sub, p, c.value, "");
    }
    case "hasTag":
      return `EXISTS (SELECT 1 FROM customer_tags ct WHERE ct.customer_key = m.customer_key AND ct.tag = ${p.add(c.tag ?? c.value)})`;
    case "notHasTag":
      return `NOT EXISTS (SELECT 1 FROM customer_tags ct WHERE ct.customer_key = m.customer_key AND ct.tag = ${p.add(c.tag ?? c.value)})`;
    default: {
      const def = SCALAR[c.field];
      if (!def) throw new Error(`Unknown segment field: ${c.field}`);
      return cmp(c.op, def.col, p, c.value, castFor(def.type));
    }
  }
}

function groupSql(g: SegmentCriteria, p: Params): string {
  const parts: string[] = [];
  for (const c of g.conditions ?? []) parts.push(conditionSql(c, p));
  for (const sub of g.groups ?? []) {
    const s = groupSql(sub, p);
    // An empty sub-group adds no constraint. Skipping it (rather than emitting a
    // literal) is what prevents `A OR (empty group)` from collapsing to match-all.
    if (s) parts.push(`(${s})`);
  }
  // Empty group → "" sentinel resolved by the caller. This used to return literal
  // "true", so empty criteria (or an empty group under OR) matched the ENTIRE
  // customer base — and a subsequent push would tag everyone in Omnisend.
  if (!parts.length) return "";
  return parts.join(g.match === "any" ? " OR " : " AND ");
}

/** True when the criteria contains at least one real condition (recursively). */
export function hasAnyCondition(criteria: SegmentCriteria): boolean {
  if ((criteria.conditions?.length ?? 0) > 0) return true;
  return (criteria.groups ?? []).some(hasAnyCondition);
}

export function buildWhere(criteria: SegmentCriteria): { where: string; params: unknown[] } {
  const p = new Params();
  const where = groupSql(criteria, p);
  // A degenerate/empty criteria matches no one (safe default) — never everyone.
  return { where: where || "false", params: p.values };
}

/**
 * Which derived tables this criteria actually READS, beyond customer_metrics.
 *
 * Used by materializeSegment to refuse to act on a result computed against a
 * half-rebuilt base. It is derived by COMPILING the criteria and inspecting the
 * SQL — deliberately not from a hand-listed set of product-aware fields. A list
 * is exactly what went stale last time: the previous guard named
 * `customer_metrics` and recompute repopulates that BEFORE
 * `customer_product_stats`, so the one table the product segments read was the
 * one nothing checked. Reading the compiled SQL means a seventh product-aware
 * field is covered on the day it is written, with no second place to update.
 */
export function criteriaBaseTables(criteria: SegmentCriteria): string[] {
  const { where } = buildWhere(criteria);
  const tables = ["customer_metrics"];
  if (where.includes("customer_product_stats")) tables.push("customer_product_stats");
  return tables;
}

export async function countMatching(criteria: SegmentCriteria): Promise<number> {
  const { where, params } = buildWhere(criteria);
  const { rows } = await getClient().query<{ n: number }>(
    `SELECT COUNT(*)::int n FROM customer_metrics m WHERE ${where}`,
    params,
  );
  return rows[0]?.n ?? 0;
}

export async function matchingKeys(criteria: SegmentCriteria): Promise<string[]> {
  const { where, params } = buildWhere(criteria);
  const { rows } = await getClient().query<{ customer_key: string }>(
    `SELECT customer_key FROM customer_metrics m WHERE ${where}`,
    params,
  );
  return rows.map((r) => r.customer_key);
}

/** A segment reduced to what live evaluation needs. */
export interface EvaluableSegment {
  id: number;
  criteria: SegmentCriteria;
}

/**
 * Combine several segments' WHERE clauses into ONE statement.
 *
 * Each buildWhere() numbers its own params from $1, so they can't just be
 * concatenated — every clause's placeholders are shifted past the params already
 * collected. The `where` string is generated entirely by this module (values are
 * never interpolated, only `$n` placeholders), so rewriting `$n` is safe here in a
 * way it would not be for arbitrary SQL.
 *
 * One statement rather than one per segment: on the neon-http driver every query
 * is its own round trip, so N segments would be N round trips on a page render.
 */
function combine(segs: EvaluableSegment[], seed: unknown[], row: (id: number, where: string) => string): {
  sql: string;
  params: unknown[];
} {
  const params = [...seed];
  const parts: string[] = [];
  for (const s of segs) {
    // Per-segment fault isolation: one corrupt criteria row (a field the DSL no
    // longer knows, a hand-edited jsonb) must not 500 the badges and counts for
    // EVERY segment — the whole point of combining into one statement.
    let where: string;
    let own: unknown[];
    try {
      ({ where, params: own } = buildWhere(s.criteria));
    } catch (err) {
      console.error(`[segments] segment ${s.id} has invalid criteria — excluded from live evaluation:`, err);
      where = "false";
      own = [];
    }
    const offset = params.length;
    const shifted = where.replace(/\$(\d+)/g, (_m, d: string) => `$${Number(d) + offset}`);
    params.push(...own);
    parts.push(row(Number(s.id), shifted));
  }
  return { sql: parts.join(" UNION ALL "), params };
}

/**
 * Which of these segments does ONE customer match RIGHT NOW?
 *
 * Evaluated live against the database instead of reading the `segment_members`
 * snapshot, which is only rebuilt nightly (or when a segment's criteria change) —
 * so a contact's badges would otherwise keep showing yesterday's answer after you
 * changed their status or tags. Deriving beats cache-invalidation here: there is
 * no write site to remember to hook.
 *
 * Caveat worth knowing: fields sourced from `customer_metrics` (spend, RFM,
 * recency, lifecycle) are themselves a nightly rollup, so those react on the next
 * recompute, not instantly. Tags, profile fields and ownership are live.
 */
export async function matchingSegmentIds(segs: EvaluableSegment[], customerKey: string): Promise<Set<number>> {
  if (!segs.length) return new Set();
  const { sql, params } = combine(segs, [customerKey], (id, where) =>
    `SELECT ${id}::int AS id WHERE EXISTS (SELECT 1 FROM customer_metrics m WHERE m.customer_key = $1 AND (${where}))`,
  );
  const { rows } = await getClient().query<{ id: number }>(sql, params);
  return new Set(rows.map((r) => r.id));
}

/** Live member count for several segments, in one statement. id → count. */
export async function countMatchingMany(segs: EvaluableSegment[]): Promise<Map<number, number>> {
  if (!segs.length) return new Map();
  const { sql, params } = combine(segs, [], (id, where) =>
    `SELECT ${id}::int AS id, (SELECT COUNT(*)::int FROM customer_metrics m WHERE ${where}) AS n`,
  );
  const { rows } = await getClient().query<{ id: number; n: number }>(sql, params);
  return new Map(rows.map((r) => [r.id, r.n]));
}

/**
 * Does a single customer satisfy the criteria? Reuses the same WHERE-builder so
 * automation `condition` steps support every scalar/product/tag field for free.
 */
export async function matchesKey(criteria: SegmentCriteria, customerKey: string): Promise<boolean> {
  const p = new Params();
  const where = groupSql(criteria, p) || "false";
  const keyParam = p.add(customerKey);
  const { rows } = await getClient().query<{ ok: boolean }>(
    `SELECT true ok FROM customer_metrics m WHERE m.customer_key = ${keyParam} AND (${where}) LIMIT 1`,
    p.values,
  );
  return rows.length > 0;
}
