/**
 * How good the app's forecasts actually turned out to be.
 *
 * Every figure here is shaped by one rule: **a prediction that failed to resolve
 * is a result, not missing data.** The obvious way to score a reorder date is to
 * average the error in days — but that average can only be taken over customers
 * who came back, so a model that misses everyone who churns would score
 * beautifully. `onTimeRate` is therefore computed over ALL resolved predictions
 * with `no_order` in the denominator, and the day-error is reported separately
 * and labelled as covering returners only. The two numbers answer different
 * questions and the type keeps them apart so a caller cannot quietly use the
 * flattering one.
 *
 * The same rule shapes `coverage`: customers with no usable cadence are excluded
 * from scoring, and the count of them travels WITH the accuracy figures rather
 * than being available separately. A screen cannot render "82% on time" without
 * also having in hand the number of customers that 82% says nothing about.
 *
 * And a raw score is not evidence either. A Brier score of 0.18 sounds decent
 * until you learn that always guessing the base rate scores 0.17. Every
 * probability metric here ships with the naive baseline it has to beat.
 */
import { getClient } from "@/db";

export interface Coverage {
  /** Customers whose predictions are being scored (≥2 orders, real cadence). */
  scored: number;
  /** Customers deliberately excluded — the model has no cadence for them. */
  notScored: number;
}

export interface ReorderAccuracy {
  logged: number;
  pending: number;
  resolved: number;
  onTime: number;
  early: number;
  late: number;
  /** Predicted a reorder; the grace period expired with no order at all. */
  noOrder: number;
  /** On-time as a share of ALL resolved predictions — no-shows included. */
  onTimeRate: number | null;
  /** Median |error| in days, **over returners only**. Never the headline. */
  medianAbsErrorDays: number | null;
  /** Median signed error: negative = they came back sooner than predicted. */
  medianSignedErrorDays: number | null;
}

export interface ChurnBucket {
  label: string;
  n: number;
  /** Mean risk the model assigned in this band, 0-100. */
  meanPredicted: number;
  /** Share of them that actually lapsed, 0-100. Calibration = these two agree. */
  observedLapseRate: number;
}

export interface ChurnAccuracy {
  logged: number;
  pending: number;
  resolved: number;
  /** Mean squared error of the probability. Lower is better; 0 is perfect. */
  brier: number | null;
  /** What "always guess the base rate" scores. The model must beat this or it
   * is adding nothing over a constant. */
  baselineBrier: number | null;
  /** Share that actually lapsed, 0-100 — the base rate being predicted. */
  observedLapseRate: number | null;
  buckets: ChurnBucket[];
}

export interface ClvAccuracy {
  logged: number;
  pending: number;
  resolved: number;
  /** When the oldest open forecast can first be judged. A 12-month prediction
   * has no accuracy until 12 months have passed, and saying so is the honest
   * answer — an empty panel would read as "fine". */
  firstAnswerAt: string | null;
  totalPredicted: number | null;
  totalActual: number | null;
  medianAbsErrorPct: number | null;
}

export interface PredictionAccuracy {
  coverage: Coverage;
  reorder: ReorderAccuracy;
  churn: ChurnAccuracy;
  clv: ClvAccuracy;
}

const CADENCE = `m.source = 'woo' AND m.paid_orders_count >= 2
  AND m.median_interpurchase_days IS NOT NULL AND m.median_interpurchase_days > 0`;

const num = (v: unknown): number | null => (v == null ? null : Number(v));
const int = (v: unknown): number => Number(v ?? 0);

export async function predictionAccuracy(): Promise<PredictionAccuracy> {
  const c = getClient();

  const [{ rows: cov }, { rows: reo }, { rows: ch }, { rows: buckets }, { rows: clv }] = await Promise.all([
    c.query(
      `SELECT count(*) FILTER (WHERE ${CADENCE})::int AS scored,
              count(*) FILTER (WHERE m.source = 'woo' AND NOT (${CADENCE}))::int AS not_scored
         FROM customer_metrics m`,
    ),
    c.query(
      `SELECT count(*)::int AS logged,
              count(*) FILTER (WHERE resolved_at IS NULL)::int   AS pending,
              count(*) FILTER (WHERE resolved_at IS NOT NULL)::int AS resolved,
              count(*) FILTER (WHERE outcome = 'on_time')::int   AS on_time,
              count(*) FILTER (WHERE outcome = 'early')::int     AS early,
              count(*) FILTER (WHERE outcome = 'late')::int      AS late,
              count(*) FILTER (WHERE outcome = 'no_order')::int  AS no_order,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY abs(error))
                FILTER (WHERE error IS NOT NULL) AS median_abs_err,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY error)
                FILTER (WHERE error IS NOT NULL) AS median_signed_err
         FROM prediction_log WHERE kind = 'reorder_date'`,
    ),
    c.query(
      `SELECT count(*)::int AS logged,
              count(*) FILTER (WHERE resolved_at IS NULL)::int   AS pending,
              count(*) FILTER (WHERE resolved_at IS NOT NULL)::int AS resolved,
              avg(power(predicted_num / 100.0 - actual_num, 2))
                FILTER (WHERE resolved_at IS NOT NULL) AS brier,
              avg(actual_num) FILTER (WHERE resolved_at IS NOT NULL) AS base_rate
         FROM prediction_log WHERE kind = 'churn_90d'`,
    ),
    c.query(
      // LEAST() keeps a risk of exactly 100 inside the top band — width_bucket
      // puts an on-the-upper-bound value in an overflow bucket of its own.
      `SELECT width_bucket(LEAST(predicted_num, 99.9999), 0, 100, 5)::int AS b,
              count(*)::int AS n,
              avg(predicted_num)      AS mean_pred,
              avg(actual_num) * 100.0 AS observed
         FROM prediction_log
        WHERE kind = 'churn_90d' AND resolved_at IS NOT NULL AND predicted_num IS NOT NULL
        GROUP BY 1 ORDER BY 1`,
    ),
    c.query(
      `SELECT count(*)::int AS logged,
              count(*) FILTER (WHERE resolved_at IS NULL)::int   AS pending,
              count(*) FILTER (WHERE resolved_at IS NOT NULL)::int AS resolved,
              min(due_at) FILTER (WHERE resolved_at IS NULL)     AS first_answer_at,
              sum(predicted_num) FILTER (WHERE resolved_at IS NOT NULL) AS total_predicted,
              sum(actual_num)    FILTER (WHERE resolved_at IS NOT NULL) AS total_actual,
              percentile_cont(0.5) WITHIN GROUP (
                ORDER BY abs(error) / NULLIF(predicted_num, 0) * 100.0)
                FILTER (WHERE resolved_at IS NOT NULL AND predicted_num > 0) AS median_abs_pct
         FROM prediction_log WHERE kind = 'clv_12m'`,
    ),
  ]);

  const r = reo[0] ?? {};
  const resolved = int(r.resolved);
  const cRow = ch[0] ?? {};
  const baseRate = num(cRow.base_rate);
  const clvRow = clv[0] ?? {};

  return {
    coverage: { scored: int(cov[0]?.scored), notScored: int(cov[0]?.not_scored) },
    reorder: {
      logged: int(r.logged),
      pending: int(r.pending),
      resolved,
      onTime: int(r.on_time),
      early: int(r.early),
      late: int(r.late),
      noOrder: int(r.no_order),
      // Denominator is every resolved prediction. A no-show is a miss.
      onTimeRate: resolved > 0 ? (int(r.on_time) / resolved) * 100 : null,
      medianAbsErrorDays: num(r.median_abs_err),
      medianSignedErrorDays: num(r.median_signed_err),
    },
    churn: {
      logged: int(cRow.logged),
      pending: int(cRow.pending),
      resolved: int(cRow.resolved),
      brier: num(cRow.brier),
      // A constant predictor guessing the base rate p scores p(1-p).
      baselineBrier: baseRate == null ? null : baseRate * (1 - baseRate),
      observedLapseRate: baseRate == null ? null : baseRate * 100,
      buckets: buckets.map((b) => ({
        label: bucketLabel(int(b.b)),
        n: int(b.n),
        meanPredicted: Number(b.mean_pred ?? 0),
        observedLapseRate: Number(b.observed ?? 0),
      })),
    },
    clv: {
      logged: int(clvRow.logged),
      pending: int(clvRow.pending),
      resolved: int(clvRow.resolved),
      firstAnswerAt: clvRow.first_answer_at ? new Date(clvRow.first_answer_at as string).toISOString() : null,
      totalPredicted: num(clvRow.total_predicted),
      totalActual: num(clvRow.total_actual),
      medianAbsErrorPct: num(clvRow.median_abs_pct),
    },
  };
}

/** width_bucket returns 1..5 for a 5-band split of 0-100. */
function bucketLabel(b: number): string {
  const lo = (b - 1) * 20;
  return `${lo}–${lo + 19}`;
}
