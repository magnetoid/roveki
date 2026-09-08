/**
 * Writing down what the app predicted, and later what actually happened.
 *
 * The app has always forecast a reorder date, a churn risk and a 12-month value
 * for every customer, and it has never once checked whether any of them came
 * true. This module is the check. It has two halves, both idempotent and both
 * safe to run every night:
 *
 *   snapshotPredictions()   — log today's live forecasts as dated claims
 *   resolveDuePredictions() — judge the claims that have come due
 *
 * ## Why the log only holds FORWARD claims
 *
 * `snapshot` deliberately skips a customer whose predicted reorder date has
 * already passed. That is not squeamishness about bad news — it is the only way
 * the two halves stay honest about different questions:
 *
 *   - This log answers "of the forecasts we made, how many came true?" Every row
 *     is a claim about the future at the moment it was written.
 *   - `backtest.ts` answers "how good is the model on the history we already
 *     have?" by replaying it over 100k past orders.
 *
 * Logging an already-overdue customer would mix the two: a retro-prediction
 * about a date in the past resolves the instant it is written, so day one would
 * report thousands of "misses" that measure the standing backlog rather than the
 * model's forward accuracy. The backtest covers that ground properly.
 *
 * ## Why the population is narrowed
 *
 * Churn and CLV are only logged for customers with at least two paid orders and
 * a real median interval. Below that the model has no cadence to work from and
 * decays against a default horizon instead — so a one-time buyer from 2024 is
 * scored "will churn", duly does not order, and the prediction is marked
 * correct. Thousands of those would swamp the metric with cases the model can't
 * get wrong, which is the same defect as an alarm that always fires.
 * `snapshotPredictions` returns the excluded count so the UI can say so out loud
 * rather than quietly reporting accuracy over the easy half of the book.
 */
import { getClient } from "@/db";
import { refundExVatSql } from "@/lib/analytics/config";
import { customerKeyMatchSql } from "@/lib/crm/alias";

/** Statuses that count as a real order, matching recompute's `paidStatuses`. */
const PAID = `'completed','processing'`;

/** Every kind of prediction this app records — the single source of truth.
 * Anything that enumerates kinds (pruning, reporting) derives its list from
 * here rather than repeating it, because a hand-copied list is how the segment
 * DSL quietly lost four fields. */
export const PREDICTION_KINDS = ["reorder_date", "churn_90d", "clv_12m"] as const;
export type PredictionKind = (typeof PREDICTION_KINDS)[number];

/** How long after the predicted date we wait before calling it a no-show:
 * half the customer's own cycle, never less than a fortnight. */
const GRACE_SQL = `GREATEST(14, round(m.median_interpurchase_days * 0.5)::int)`;

/** How close counts as right: a quarter of the customer's own cycle, never
 * tighter than a week. Scaling by cadence matters — being 10 days out on a
 * 14-day reorder is a different claim from 10 days out on a 200-day one. */
const TOLERANCE_SQL = `GREATEST(7, round(m.median_interpurchase_days * 0.25)::int)`;

/** The window a churn score is judged over: did they order again within it? */
export const CHURN_HORIZON_DAYS = 90;
/** The window a CLV forecast is judged over. */
export const CLV_HORIZON_DAYS = 365;

/**
 * The population where a cadence-based prediction is a real claim.
 * `m` must be the `customer_metrics` alias.
 */
const HAS_CADENCE = `m.source = 'woo'
  AND m.paid_orders_count >= 2
  AND m.median_interpurchase_days IS NOT NULL
  AND m.median_interpurchase_days > 0`;

export interface SnapshotResult {
  reorder: number;
  churn: number;
  clv: number;
  /** Customers with no usable cadence, so deliberately not scored. Reported so
   * the accuracy figures can never be read as covering the whole book. */
  skippedNoCadence: number;
}

/**
 * Log every live forecast that is a claim about the future.
 *
 * Idempotent by construction: `(customer_key, kind, anchor)` is unique and the
 * anchor is what the prediction is ABOUT, not when it was taken. A reorder date
 * is anchored to the order that started the clock, so re-running this on the
 * same day — or five times an hour — inserts nothing new. Only a fresh order
 * (new anchor) or a new month produces a row.
 */
export async function snapshotPredictions(): Promise<SnapshotResult> {
  const c = getClient();

  // --- reorder date: one claim per order, made the night after that order ---
  const { rows: reorderRows } = await c.query<{ id: number }>(
    `INSERT INTO prediction_log
       (customer_key, kind, anchor, anchor_at, due_at, predicted_date, basis)
     SELECT m.customer_key,
            'reorder_date',
            to_char(m.last_order_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS'),
            m.last_order_at,
            m.predicted_next_order_at + make_interval(days => ${GRACE_SQL}),
            m.predicted_next_order_at,
            jsonb_build_object(
              'medianIntervalDays', m.median_interpurchase_days,
              'paidOrdersCount', m.paid_orders_count,
              'toleranceDays', ${TOLERANCE_SQL}
            )
       FROM customer_metrics m
      WHERE ${HAS_CADENCE}
        AND m.last_order_at IS NOT NULL
        AND m.predicted_next_order_at IS NOT NULL
        -- Forward claims only. See the module header.
        AND m.predicted_next_order_at > now()
     ON CONFLICT (customer_key, kind, anchor) DO NOTHING
     RETURNING id`,
  );

  // --- churn + CLV: one claim per customer per month ---
  const { rows: churnRows } = await c.query<{ id: number }>(
    `INSERT INTO prediction_log
       (customer_key, kind, anchor, due_at, predicted_num, basis)
     SELECT m.customer_key,
            'churn_90d',
            to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM'),
            now() + make_interval(days => ${CHURN_HORIZON_DAYS}),
            m.churn_risk,
            jsonb_build_object(
              'recencyDays', m.recency_days,
              'medianIntervalDays', m.median_interpurchase_days,
              'paidOrdersCount', m.paid_orders_count
            )
       FROM customer_metrics m
      WHERE ${HAS_CADENCE} AND m.churn_risk IS NOT NULL
     ON CONFLICT (customer_key, kind, anchor) DO NOTHING
     RETURNING id`,
  );

  const { rows: clvRows } = await c.query<{ id: number }>(
    `INSERT INTO prediction_log
       (customer_key, kind, anchor, due_at, predicted_num, basis)
     SELECT m.customer_key,
            'clv_12m',
            to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM'),
            now() + make_interval(days => ${CLV_HORIZON_DAYS}),
            m.predicted_clv,
            jsonb_build_object(
              'aov', m.aov,
              'frequency365', m.frequency365,
              'medianIntervalDays', m.median_interpurchase_days
            )
       FROM customer_metrics m
      WHERE ${HAS_CADENCE} AND m.predicted_clv IS NOT NULL
     ON CONFLICT (customer_key, kind, anchor) DO NOTHING
     RETURNING id`,
  );

  const { rows: skipped } = await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM customer_metrics m
      WHERE m.source = 'woo' AND NOT (${HAS_CADENCE})`,
  );

  return {
    reorder: reorderRows.length,
    churn: churnRows.length,
    clv: clvRows.length,
    skippedNoCadence: skipped[0]?.n ?? 0,
  };
}

export interface ResolveResult {
  reorder: number;
  churn: number;
  clv: number;
}

/**
 * Judge the claims that can now be judged.
 *
 * A reorder prediction resolves the moment the customer orders — waiting for the
 * grace period would throw away the fact that they came back early. It also
 * resolves when the grace expires with nothing, and THAT is the case this whole
 * module exists to record: `no_order` is an outcome, not missing data.
 *
 * The `LIMIT` is a per-run cap, not a filter on correctness — anything left is
 * picked up on the next run, because nothing here is time-sensitive.
 */
export async function resolveDuePredictions(limit = 5000): Promise<ResolveResult> {
  const c = getClient();

  // --- reorder_date ---
  //
  // Every verdict here is read from `woo_orders` — the source of truth — and
  // never from `customer_metrics`. An earlier draft used the derived
  // `last_order_at` as a cheap "have they been back?" test, which would have
  // made resolution silently stop whenever the recompute was stale: no
  // resolutions, and an empty result reads exactly like "nothing was due".
  //
  // It is affordable because `customerKeyMatchSql` matches orders through an
  // IN-list on the indexed `email_normalized` column instead of the correlated
  // `foldedCk()` form, which would defeat that index on a per-row predicate.
  //
  // Ordered by due date so the rows most likely to resolve are always the ones
  // examined: anything past the cap is picked up on a later run, and a row can
  // only be delayed, never skipped.
  const { rows: reorderRows } = await c.query<{ id: number }>(
    `WITH due AS (
       SELECT p.id, p.customer_key, p.anchor_at, p.predicted_date, p.due_at,
              COALESCE((p.basis->>'toleranceDays')::numeric, 7) AS tol
         FROM prediction_log p
        WHERE p.kind = 'reorder_date' AND p.resolved_at IS NULL
        ORDER BY p.due_at ASC
        LIMIT ${Math.max(1, Math.min(20000, limit))}
     ),
     found AS (
       SELECT d.*,
              (SELECT MIN(o.date_created) FROM woo_orders o
                WHERE ${customerKeyMatchSql("o.email_normalized", "d.customer_key")}
                  AND o.status IN (${PAID})
                  AND o.date_created > d.anchor_at) AS first_order
         FROM due d
     ),
     judged AS (
       SELECT f.id, f.first_order,
              CASE WHEN f.first_order IS NOT NULL
                   THEN EXTRACT(EPOCH FROM (f.first_order - f.predicted_date)) / 86400.0
              END AS err_days,
              f.tol, f.due_at
         FROM found f
        -- Resolve on the order OR on the deadline. Never before either.
        WHERE f.first_order IS NOT NULL OR f.due_at <= now()
     )
     UPDATE prediction_log p
        SET resolved_at = now(),
            actual_date = j.first_order,
            error       = round(j.err_days, 4),
            outcome     = CASE
                            WHEN j.first_order IS NULL      THEN 'no_order'
                            WHEN abs(j.err_days) <= j.tol   THEN 'on_time'
                            WHEN j.err_days < 0             THEN 'early'
                            ELSE 'late'
                          END
       FROM judged j
      WHERE p.id = j.id
      RETURNING p.id`,
  );

  // --- churn_90d: did they order at all inside the horizon? ---
  //
  // actual_num is 1 when the customer LAPSED (no order in the window) and 0 when
  // they stayed active, so it lines up with churn_risk being P(lapsed): the
  // signed error is (predicted probability - what happened), and squaring it
  // gives a Brier score directly.
  const { rows: churnRows } = await c.query<{ id: number }>(
    `WITH due AS (
       SELECT p.id, p.customer_key, p.made_at, p.due_at, p.predicted_num
         FROM prediction_log p
        WHERE p.kind = 'churn_90d' AND p.resolved_at IS NULL AND p.due_at <= now()
        LIMIT ${Math.max(1, Math.min(20000, limit))}
     ),
     judged AS (
       SELECT d.id, d.predicted_num,
              CASE WHEN EXISTS (
                     SELECT 1 FROM woo_orders o
                      WHERE ${customerKeyMatchSql("o.email_normalized", "d.customer_key")}
                        AND o.status IN (${PAID})
                        AND o.date_created > d.made_at
                        AND o.date_created <= d.due_at)
                   THEN 0 ELSE 1 END AS lapsed
         FROM due d
     )
     UPDATE prediction_log p
        SET resolved_at = now(),
            actual_num  = j.lapsed,
            error       = round(j.predicted_num / 100.0 - j.lapsed, 4),
            outcome     = CASE WHEN j.lapsed = 1 THEN 'lapsed' ELSE 'active' END
       FROM judged j
      WHERE p.id = j.id
      RETURNING p.id`,
  );

  // --- clv_12m: what did they actually spend, on the ex-VAT basis the
  // forecast was made on (line totals net of that order's refund)? ---
  const { rows: clvRows } = await c.query<{ id: number }>(
    `WITH due AS (
       SELECT p.id, p.customer_key, p.made_at, p.due_at, p.predicted_num
         FROM prediction_log p
        WHERE p.kind = 'clv_12m' AND p.resolved_at IS NULL AND p.due_at <= now()
        LIMIT ${Math.max(1, Math.min(20000, limit))}
     ),
     judged AS (
       SELECT d.id, d.predicted_num,
              COALESCE((
                SELECT SUM(GREATEST(COALESCE(li.line_total, 0) - (${refundExVatSql("o")}), 0))
                  FROM woo_orders o
                  LEFT JOIN LATERAL (
                        SELECT SUM(i.total::numeric) AS line_total
                          FROM woo_order_items i WHERE i.order_id = o.id) li ON true
                 WHERE ${customerKeyMatchSql("o.email_normalized", "d.customer_key")}
                   AND o.status IN (${PAID})
                   AND o.date_created > d.made_at
                   AND o.date_created <= d.due_at), 0) AS actual
         FROM due d
     )
     UPDATE prediction_log p
        SET resolved_at = now(),
            actual_num  = round(j.actual, 4),
            error       = round(j.predicted_num - j.actual, 4),
            outcome     = 'scored'
       FROM judged j
      WHERE p.id = j.id
      RETURNING p.id`,
  );

  return { reorder: reorderRows.length, churn: churnRows.length, clv: clvRows.length };
}

/**
 * Drop resolved rows past their useful life, so the table stays bounded.
 * Unresolved rows are never pruned — an open claim is the point of the table.
 */
export async function prunePredictionLog(keepDays = 730): Promise<number> {
  // `kind = ANY(...)` first so this uses prediction_log_resolved_idx
  // (kind, resolved_at) as three index scans. Without a leading-column
  // predicate Postgres cannot use that index at all and the nightly prune
  // becomes a full scan of a table that grows forever.
  const { rows } = await getClient().query<{ id: number }>(
    `DELETE FROM prediction_log
      WHERE kind = ANY($2::text[])
        AND resolved_at IS NOT NULL
        AND resolved_at < now() - make_interval(days => $1::int)
      RETURNING id`,
    [Math.max(90, keepDays), [...PREDICTION_KINDS]],
  );
  return rows.length;
}
