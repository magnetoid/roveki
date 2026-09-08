/**
 * Replaying the reorder model over the order history it never got graded on.
 *
 * The forward log (`log.ts`) is the honest instrument, but its first verdict
 * arrives a reorder cycle from now — a median of 53 days here. That is too long
 * to wait to find out whether the number driving the daily worklist is any good,
 * and the answer is already sitting in 100k past orders.
 *
 * So: walk each customer's orders in time order and, at every point, compute
 * exactly what the deployed model would have said standing there — the median of
 * the gaps observed SO FAR, added to the order in hand — then look at when they
 * actually came back. No hindsight leaks in: the median at step k uses only gaps
 * 1..k, never the whole series.
 *
 * ## The two things that stop this flattering the model
 *
 * **The open tail is counted.** A customer's last order has a prediction and no
 * next order. Dropping those would silently exclude everyone who never came back
 * — precisely the customers the model is worst on — and score it only on people
 * who returned. They are reported as `openTail`, split into still-plausible and
 * grace-expired.
 *
 * **There is a baseline.** "72% within tolerance" means nothing on its own,
 * because tolerance scales with the customer's own cycle: a slack band on a slow
 * reorderer is easy to hit. The same replay is therefore run against a constant
 * predictor — every customer reorders after the GLOBAL median gap — judged by
 * the identical rule. If per-customer cadence cannot beat one number applied to
 * everybody, the modelling is decoration and should be deleted rather than
 * decorated further.
 */
import { getClient } from "@/db";
import { foldedCk } from "@/lib/analytics/recompute";
import { reorderConfidence, REORDER_CONFIDENCES, type ReorderConfidence } from "@/lib/analytics/scoring";

const DAY_S = 86_400;
const PAID = `'completed','processing'`;

/** Minimum paid orders before a customer can be replayed: two to form a median,
 * a third to have something to check the prediction against. */
export const MIN_ORDERS_TO_REPLAY = 3;

export interface BacktestArm {
  onTime: number;
  early: number;
  late: number;
  onTimeRate: number | null;
  medianAbsErrorDays: number | null;
  medianSignedErrorDays: number | null;
  p90AbsErrorDays: number | null;
}

export interface BacktestResult {
  ordersScanned: number;
  customersReplayed: number;
  customersSkipped: number;
  /** Closed intervals — a prediction with a real next order to check it. */
  predictions: number;
  model: BacktestArm;
  /** The same rule applied to "everyone reorders after the global median gap". */
  baseline: BacktestArm;
  globalMedianGapDays: number | null;
  /**
   * Accuracy per confidence band, MEASURED — the reason `reorderConfidence()`
   * stores no hit rate of its own. Bucketed with that exact function, so the
   * label a customer carries in the app and the rate reported for that label
   * cannot drift apart. Ordered high → low.
   */
  byConfidence: Array<{ confidence: ReorderConfidence; arm: BacktestArm; share: number }>;
  /** Each customer's LAST order: a live prediction with no next order yet. */
  openTail: {
    /** Predicted date + grace still in the future — nothing to conclude. */
    pending: number;
    /** Grace expired with no further order. The model said they'd be back. */
    noOrder: number;
  };
}

interface OrderRow {
  ck: string;
  t: string | number;
}

/** Median matching Postgres `PERCENTILE_CONT(0.5)`: interpolated, so an even
 * count averages the two middle values. `xs` must already be sorted. */
function median(xs: number[]): number {
  const n = xs.length;
  if (n === 0) return NaN;
  const pos = 0.5 * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? xs[lo] : xs[lo] + (xs[hi] - xs[lo]) * (pos - lo);
}

function quantileOfSorted(xs: number[], q: number): number | null {
  if (!xs.length) return null;
  const pos = q * (xs.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? xs[lo] : xs[lo] + (xs[hi] - xs[lo]) * (pos - lo);
}

function insertSorted(xs: number[], v: number): void {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  xs.splice(lo, 0, v);
}

/** The judging rule, identical to the forward log's: a quarter of the
 * customer's own cycle, never tighter than a week. */
function toleranceDays(medianGap: number): number {
  return Math.max(7, Math.round(medianGap * 0.25));
}

/** Grace before a no-show is called, identical to the forward log's. */
function graceDays(medianGap: number): number {
  return Math.max(14, Math.round(medianGap * 0.5));
}

class Arm {
  onTime = 0;
  early = 0;
  late = 0;
  private errors: number[] = [];

  score(errorDays: number, tol: number): void {
    this.errors.push(errorDays);
    if (Math.abs(errorDays) <= tol) this.onTime += 1;
    else if (errorDays < 0) this.early += 1;
    else this.late += 1;
  }

  finish(): BacktestArm {
    const n = this.onTime + this.early + this.late;
    const signed = [...this.errors].sort((a, b) => a - b);
    const abs = this.errors.map(Math.abs).sort((a, b) => a - b);
    return {
      onTime: this.onTime,
      early: this.early,
      late: this.late,
      onTimeRate: n > 0 ? (this.onTime / n) * 100 : null,
      medianAbsErrorDays: abs.length ? median(abs) : null,
      medianSignedErrorDays: signed.length ? median(signed) : null,
      p90AbsErrorDays: quantileOfSorted(abs, 0.9),
    };
  }
}

/**
 * Replay the model over history.
 *
 * `nowMs` is injectable so the open-tail verdict is deterministic in tests —
 * "has the grace expired?" is the one question here that depends on the clock.
 */
export async function backtestReorder(
  opts: { since?: string; nowMs?: number } = {},
): Promise<BacktestResult> {
  const nowS = (opts.nowMs ?? Date.now()) / 1000;
  const params: unknown[] = [];
  let sinceClause = "";
  if (opts.since) {
    params.push(opts.since);
    sinceClause = ` AND date_created >= $1::timestamptz`;
  }

  // Epoch seconds rather than ISO strings: the same information in a third of
  // the bytes, and this pulls every paid order in the store.
  const { rows } = await getClient().query<OrderRow>(
    `SELECT ${foldedCk()} AS ck, extract(epoch FROM date_created)::bigint AS t
       FROM woo_orders
      WHERE email_normalized IS NOT NULL AND status IN (${PAID})
        AND date_created IS NOT NULL${sinceClause}
      ORDER BY 1, 2`,
    params,
  );

  // Group runs of the same customer — the query already ordered by (ck, t).
  const groups: number[][] = [];
  let currentKey: string | null = null;
  let current: number[] = [];
  for (const r of rows) {
    if (r.ck !== currentKey) {
      if (current.length) groups.push(current);
      currentKey = r.ck;
      current = [];
    }
    current.push(Number(r.t));
  }
  if (current.length) groups.push(current);

  const replayable = groups.filter((g) => g.length >= MIN_ORDERS_TO_REPLAY);

  // Pass 1: the global median gap, which is the baseline's single prediction.
  const allGaps: number[] = [];
  for (const g of replayable) {
    for (let i = 1; i < g.length; i++) allGaps.push((g[i] - g[i - 1]) / DAY_S);
  }
  allGaps.sort((a, b) => a - b);
  const globalMedian = allGaps.length ? median(allGaps) : null;

  // Pass 2: replay both arms and the open tail.
  const model = new Arm();
  const baseline = new Arm();
  // One arm per confidence band, filled with the SAME function the app labels
  // customers with, so "high confidence" on a contact page and "high" here are
  // the same claim measured against the same history.
  const byBand = new Map<ReorderConfidence, Arm>(REORDER_CONFIDENCES.map((c) => [c, new Arm()]));
  let predictions = 0;
  let pending = 0;
  let noOrder = 0;

  for (const g of replayable) {
    const gaps: number[] = [];
    for (let i = 1; i < g.length; i++) {
      insertSorted(gaps, (g[i] - g[i - 1]) / DAY_S);
      // Round to 2dp exactly as recompute persists median_interpurchase_days,
      // so the replay predicts from the number the app would really have held.
      const med = Math.round(median(gaps) * 100) / 100;
      if (!(med > 0)) continue;
      const tol = toleranceDays(med);
      const predicted = g[i] + med * DAY_S;

      if (i + 1 < g.length) {
        predictions += 1;
        const err = (g[i + 1] - predicted) / DAY_S;
        model.score(err, tol);
        // `i + 1` orders have been seen at this point (i gaps), which is what
        // the app would have held in paid_orders_count standing here.
        byBand.get(reorderConfidence(med, i + 1))?.score(err, tol);
        if (globalMedian != null) {
          baseline.score((g[i + 1] - (g[i] + globalMedian * DAY_S)) / DAY_S, tol);
        }
      } else {
        // The open tail: this is the customer's most recent order, so the
        // prediction is live. Counted, never dropped.
        if (nowS > predicted + graceDays(med) * DAY_S) noOrder += 1;
        else pending += 1;
      }
    }
  }

  return {
    ordersScanned: rows.length,
    customersReplayed: replayable.length,
    customersSkipped: groups.length - replayable.length,
    predictions,
    model: model.finish(),
    baseline: baseline.finish(),
    globalMedianGapDays: globalMedian,
    byConfidence: REORDER_CONFIDENCES.map((confidence) => {
      const arm = byBand.get(confidence)!.finish();
      const n = arm.onTime + arm.early + arm.late;
      return { confidence, arm, share: predictions > 0 ? (n / predictions) * 100 : 0 };
    }).filter((b) => b.arm.onTime + b.arm.early + b.arm.late > 0),
    openTail: { pending, noOrder },
  };
}
