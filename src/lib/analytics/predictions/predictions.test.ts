import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * EVERY EXPECTED NUMBER HERE IS DERIVED BY HAND IN THE ASSERTION.
 *
 * This module exists to make the app's forecasts falsifiable, so a test suite
 * that could not itself fail would be self-defeating. The load-bearing test is
 * "a no-show counts against the model" — everything else is arithmetic, but that
 * one encodes the design decision the whole module turns on, and it is the one
 * a future simplification would quietly break: dropping unresolved rows from the
 * denominator makes every number look better and no test would notice.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let log: typeof import("./log");
let accuracy: typeof import("./accuracy");
let backtest: typeof import("./backtest");
let scoring: typeof import("../scoring");

before(async () => {
  ({ pg } = await installTestDb());
  log = await import("./log");
  accuracy = await import("./accuracy");
  backtest = await import("./backtest");
  scoring = await import("../scoring");
});
after(teardownTestDb);
beforeEach(resetTestDb);

const DAY = 86_400_000;
const iso = (daysFromNow: number) => new Date(Date.now() + daysFromNow * DAY).toISOString();

/**
 * Day-error assertions need a tolerance, not equality.
 *
 * Each seed calls `Date.now()` as it runs, so two rows written a few hundred
 * milliseconds apart are that much less than a whole number of days apart, and
 * an error of "exactly 20 days" arrives as 20.0000058. Comparing floats derived
 * from wall-clock reads is inherently flaky — this passed locally and failed in
 * the gate. A hundredth of a day (about 15 minutes) is far tighter than any
 * signal these tests distinguish (0 vs 20 vs 40) and immune to seeding jitter.
 */
const closeTo = (actual: number | null, expected: number, msg: string) =>
  assert.ok(
    actual != null && Math.abs(actual - expected) < 0.01,
    `${msg} — expected ≈${expected}, got ${actual}`,
  );

/** A customer_metrics row with a live reorder forecast. */
async function metric(opts: {
  key: string;
  lastOrderDaysAgo: number;
  medianDays: number;
  predictedInDays: number;
  orders?: number;
  churn?: number | null;
  clv?: number | null;
}) {
  await pg.query(
    `INSERT INTO customer_metrics
       (customer_key, source, email, paid_orders_count, median_interpurchase_days,
        last_order_at, predicted_next_order_at, churn_risk, predicted_clv, recency_days, aov)
     VALUES ($1,'woo',$1,$2,$3,$4::timestamptz,$5::timestamptz,$6,$7,$8,'100')`,
    [
      opts.key,
      opts.orders ?? 3,
      String(opts.medianDays),
      iso(-opts.lastOrderDaysAgo),
      iso(opts.predictedInDays),
      opts.churn ?? null,
      opts.clv == null ? null : String(opts.clv),
      opts.lastOrderDaysAgo,
    ],
  );
}

let orderSeq = 5000;
/** A paid order for a customer at `daysFromNow` (negative = in the past). */
async function order(email: string, daysFromNow: number, total = 100) {
  const id = orderSeq++;
  await pg.query(
    `INSERT INTO woo_orders (id, status, email, email_normalized, total, date_created)
     VALUES ($1,'completed',$2,$2,$3,$4::timestamptz)`,
    [id, email, String(total), iso(daysFromNow)],
  );
  await pg.query(
    `INSERT INTO woo_order_items (id, order_id, product_id, name, quantity, subtotal, total)
     VALUES ($1,$1,7,'Thing',1,$2,$2)`,
    [id, String(total)],
  );
  return id;
}

/* ------------------------------------------------------------------ */
/* snapshot                                                            */
/* ------------------------------------------------------------------ */

test("a prediction is logged once per order, not once per run", async () => {
  await metric({ key: "a@x.com", lastOrderDaysAgo: 10, medianDays: 30, predictedInDays: 20 });

  const first = await log.snapshotPredictions();
  assert.equal(first.reorder, 1, "one live forecast, one row");

  const second = await log.snapshotPredictions();
  assert.equal(second.reorder, 0, "same order, same anchor — nothing new");
  const third = await log.snapshotPredictions();
  assert.equal(third.reorder, 0);

  const { rows } = await pg.query<{ n: number }>(`SELECT count(*)::int n FROM prediction_log WHERE kind='reorder_date'`);
  assert.equal(rows[0].n, 1, "three runs, still one claim");
});

test("a new order is a new claim", async () => {
  await metric({ key: "a@x.com", lastOrderDaysAgo: 10, medianDays: 30, predictedInDays: 20 });
  await log.snapshotPredictions();

  // They order again: recompute moves last_order_at, so the anchor changes.
  await pg.query(
    `UPDATE customer_metrics SET last_order_at = $1::timestamptz, predicted_next_order_at = $2::timestamptz
      WHERE customer_key = 'a@x.com'`,
    [iso(-1), iso(29)],
  );
  const again = await log.snapshotPredictions();
  assert.equal(again.reorder, 1, "new order → new anchor → new claim");
});

test("only forward claims are logged — an already-overdue customer is not", async () => {
  // predicted date 5 days in the PAST: logging it would resolve instantly and
  // report the standing backlog as forward accuracy. That is backtest territory.
  await metric({ key: "late@x.com", lastOrderDaysAgo: 60, medianDays: 30, predictedInDays: -5 });
  const r = await log.snapshotPredictions();
  assert.equal(r.reorder, 0, "no retro-predictions in the forward log");
});

test("customers with no cadence are excluded AND counted", async () => {
  await metric({ key: "good@x.com", lastOrderDaysAgo: 10, medianDays: 30, predictedInDays: 20, churn: 40 });
  // One-time buyer: no median, so churn decays against a default horizon and the
  // prediction is not a real claim about this customer.
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, source, email, paid_orders_count, churn_risk)
     VALUES ('once@x.com','woo','once@x.com',1,95)`,
  );

  const r = await log.snapshotPredictions();
  assert.equal(r.churn, 1, "only the customer with a cadence is scored");
  assert.equal(r.skippedNoCadence, 1, "and the excluded one is reported, not hidden");
});

/* ------------------------------------------------------------------ */
/* resolve                                                             */
/* ------------------------------------------------------------------ */

/** Seed one logged reorder claim directly, so resolution can be tested without
 * depending on snapshot's population rules. */
async function claim(opts: {
  key: string;
  anchorDaysAgo: number;
  predictedDaysFromNow: number;
  tolerance?: number;
  dueDaysFromNow?: number;
}) {
  await pg.query(
    `INSERT INTO prediction_log
       (customer_key, kind, anchor, anchor_at, made_at, due_at, predicted_date, basis)
     VALUES ($1,'reorder_date',$2,$3::timestamptz,$3::timestamptz,$4::timestamptz,$5::timestamptz,
             jsonb_build_object('toleranceDays',$6::int))`,
    [
      opts.key,
      `anchor-${opts.anchorDaysAgo}`,
      iso(-opts.anchorDaysAgo),
      iso(opts.dueDaysFromNow ?? opts.predictedDaysFromNow + 14),
      iso(opts.predictedDaysFromNow),
      opts.tolerance ?? 7,
    ],
  );
}

test("an order inside tolerance is on_time, and resolves as soon as it lands", async () => {
  // Anchor 30 days ago, predicted 2 days from now, they ordered yesterday.
  // Error = -1 - 2 = -3 days, |−3| <= 7 → on_time. Due date is still 16 days
  // away, so this also proves resolution does not wait for the deadline.
  await claim({ key: "a@x.com", anchorDaysAgo: 30, predictedDaysFromNow: 2 });
  await order("a@x.com", -1);

  const r = await log.resolveDuePredictions();
  assert.equal(r.reorder, 1);
  const { rows } = await pg.query<{ outcome: string; error: string | null }>(`SELECT outcome, error FROM prediction_log`);
  assert.equal(rows[0].outcome, "on_time");
  assert.equal(Math.round(Number(rows[0].error)), -3, "ordered 3 days before predicted");
});

test("early and late are distinguished, not merged into 'wrong'", async () => {
  await claim({ key: "early@x.com", anchorDaysAgo: 30, predictedDaysFromNow: 20, tolerance: 7 });
  await order("early@x.com", -1); // 21 days before predicted

  await claim({ key: "late@x.com", anchorDaysAgo: 60, predictedDaysFromNow: -30, tolerance: 7 });
  await order("late@x.com", -1); // 29 days after predicted

  await log.resolveDuePredictions();
  const { rows } = await pg.query<{ customer_key: string; outcome: string }>(`SELECT customer_key, outcome FROM prediction_log ORDER BY customer_key`);
  assert.equal(rows[0].outcome, "early", "early@ came back 21 days ahead of the forecast");
  assert.equal(rows[1].outcome, "late", "late@ came back 29 days behind it");
});

test("the grace period expiring with no order is an outcome, not a gap", async () => {
  // Predicted 40 days ago, due 20 days ago, no orders at all.
  await claim({ key: "gone@x.com", anchorDaysAgo: 70, predictedDaysFromNow: -40, dueDaysFromNow: -20 });

  const r = await log.resolveDuePredictions();
  assert.equal(r.reorder, 1, "it resolved");
  const { rows } = await pg.query<{ outcome: string; actual_date: string | null; error: string | null }>(`SELECT outcome, actual_date, error FROM prediction_log`);
  assert.equal(rows[0].outcome, "no_order");
  assert.equal(rows[0].actual_date, null);
  assert.equal(rows[0].error, null, "there is no error in days when there was no order");
});

test("a claim that is neither due nor answered stays open", async () => {
  await claim({ key: "wait@x.com", anchorDaysAgo: 5, predictedDaysFromNow: 30, dueDaysFromNow: 44 });
  const r = await log.resolveDuePredictions();
  assert.equal(r.reorder, 0, "nothing to judge yet");
  const { rows } = await pg.query<{ resolved_at: string | null }>(`SELECT resolved_at FROM prediction_log`);
  assert.equal(rows[0].resolved_at, null);
});

test("only orders AFTER the anchor count — an earlier one is not the answer", async () => {
  await claim({ key: "a@x.com", anchorDaysAgo: 30, predictedDaysFromNow: -5, dueDaysFromNow: -1 });
  await order("a@x.com", -50); // the order BEFORE the anchor
  const r = await log.resolveDuePredictions();
  assert.equal(r.reorder, 1);
  const { rows } = await pg.query<{ outcome: string }>(`SELECT outcome FROM prediction_log`);
  assert.equal(rows[0].outcome, "no_order", "a prior order cannot satisfy a later prediction");
});

test("churn resolves as lapsed/active against a real order in the window", async () => {
  await pg.query(
    `INSERT INTO prediction_log (customer_key, kind, anchor, made_at, due_at, predicted_num)
     VALUES ('stayed@x.com','churn_90d','2026-05',$1::timestamptz,$2::timestamptz,80),
            ('went@x.com','churn_90d','2026-05',$1::timestamptz,$2::timestamptz,80)`,
    [iso(-100), iso(-10)],
  );
  await order("stayed@x.com", -50); // inside the 90-day window

  const r = await log.resolveDuePredictions();
  assert.equal(r.churn, 2);
  const { rows } = await pg.query<{ customer_key: string; outcome: string; actual_num: string; error: string }>(`SELECT customer_key, outcome, actual_num, error FROM prediction_log ORDER BY customer_key`);
  // stayed@ ordered → active → actual 0 → error = 0.80 - 0 = +0.80 (we cried wolf)
  assert.equal(rows[0].outcome, "active");
  assert.equal(Number(rows[0].actual_num), 0);
  assert.equal(Number(rows[0].error), 0.8);
  // went@ did not → lapsed → actual 1 → error = 0.80 - 1 = -0.20
  assert.equal(rows[1].outcome, "lapsed");
  assert.equal(Number(rows[1].actual_num), 1);
  assert.equal(Number(rows[1].error), -0.2);
});

/* ------------------------------------------------------------------ */
/* accuracy — the honesty rule                                         */
/* ------------------------------------------------------------------ */

test("THE ONE THAT MATTERS: a no-show counts against the model", async () => {
  // One customer came back on time. One never came back at all. If no_order is
  // dropped from the denominator this reads 100% and the model looks perfect
  // while half its forecasts failed.
  await claim({ key: "back@x.com", anchorDaysAgo: 30, predictedDaysFromNow: 1 });
  await order("back@x.com", -1);
  await claim({ key: "gone@x.com", anchorDaysAgo: 70, predictedDaysFromNow: -40, dueDaysFromNow: -20 });
  await log.resolveDuePredictions();

  const a = await accuracy.predictionAccuracy();
  assert.equal(a.reorder.resolved, 2);
  assert.equal(a.reorder.onTime, 1);
  assert.equal(a.reorder.noOrder, 1);
  assert.equal(a.reorder.onTimeRate, 50, "1 of 2 — NOT 1 of 1. The no-show is in the denominator.");

  // And the day-error must stay separate: it can only be measured on the
  // customer who returned, so it must never be presented as the accuracy.
  closeTo(a.reorder.medianAbsErrorDays, 2, "|-1 - 1| = 2 days, over returners only");
});

test("coverage travels with the accuracy figures", async () => {
  await metric({ key: "good@x.com", lastOrderDaysAgo: 10, medianDays: 30, predictedInDays: 20 });
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, source, email, paid_orders_count)
     VALUES ('once@x.com','woo','once@x.com',1)`,
  );
  const a = await accuracy.predictionAccuracy();
  assert.equal(a.coverage.scored, 1);
  assert.equal(a.coverage.notScored, 1, "a screen cannot show a rate without knowing what it omits");
});

test("churn calibration is reported against the baseline it must beat", async () => {
  // Four customers all scored 80% risk; only two actually lapsed. The model is
  // over-confident and the numbers have to say so.
  const rows = ["a", "b", "c", "d"].map((k) => `('${k}@x.com','churn_90d','2026-05', now() - interval '100 days', now() - interval '10 days', 80)`);
  await pg.query(
    `INSERT INTO prediction_log (customer_key, kind, anchor, made_at, due_at, predicted_num) VALUES ${rows.join(",")}`,
  );
  await order("a@x.com", -50);
  await order("b@x.com", -50);
  await log.resolveDuePredictions();

  const a = await accuracy.predictionAccuracy();
  assert.equal(a.churn.resolved, 4);
  assert.equal(a.churn.observedLapseRate, 50, "2 of 4 lapsed");
  // Brier = mean((0.8 - actual)^2) = ((0.8-0)^2 *2 + (0.8-1)^2 *2)/4
  //       = (0.64*2 + 0.04*2)/4 = 1.36/4 = 0.34
  assert.equal(Math.round((a.churn.brier ?? 0) * 1000) / 1000, 0.34);
  // Baseline: always guess the base rate 0.5 → 0.5 * 0.5 = 0.25.
  assert.equal(a.churn.baselineBrier, 0.25);
  assert.ok(
    (a.churn.brier ?? 0) > (a.churn.baselineBrier ?? 0),
    "0.34 is WORSE than 0.25 — on this seed the model loses to a constant, and the panel must be able to say so",
  );

  const top = a.churn.buckets.find((b) => b.label === "80–99");
  assert.equal(top?.n, 4);
  assert.equal(top?.meanPredicted, 80);
  assert.equal(top?.observedLapseRate, 50, "said 80, got 50 — that gap is the finding");
});

test("a 12-month forecast reports when it can first be answered, not an empty panel", async () => {
  await metric({ key: "a@x.com", lastOrderDaysAgo: 10, medianDays: 30, predictedInDays: 20, clv: 500 });
  await log.snapshotPredictions();
  const a = await accuracy.predictionAccuracy();
  assert.equal(a.clv.logged, 1);
  assert.equal(a.clv.resolved, 0);
  assert.ok(a.clv.firstAnswerAt, "an unanswerable metric must say WHEN, not just show nothing");
  const days = (new Date(a.clv.firstAnswerAt!).getTime() - Date.now()) / DAY;
  assert.ok(days > 360 && days < 370, `~365 days out, got ${Math.round(days)}`);
});

/* ------------------------------------------------------------------ */
/* backtest                                                            */
/* ------------------------------------------------------------------ */

test("the replay uses only what was known at the time", async () => {
  // Orders at day 0, 30, 60, 130 (gaps 30, 30, 70).
  //  - at order 2 (day 30): gaps so far [30], median 30 → predict day 60.
  //    actual day 60 → error 0 → on_time (tolerance max(7, 30*0.25=8) = 8).
  //  - at order 3 (day 60): gaps [30,30], median 30 → predict day 90.
  //    actual day 130 → error +40 → late.
  // If the replay cheated and used the FULL series (median of 30,30,70 = 30 —
  // same here) it would still differ on p90/means, so the check that matters is
  // that exactly 2 predictions are scored, not 3: the last order has no next.
  await order("a@x.com", -130);
  await order("a@x.com", -100);
  await order("a@x.com", -70);
  await order("a@x.com", 0);

  const r = await backtest.backtestReorder();
  assert.equal(r.customersReplayed, 1);
  assert.equal(r.predictions, 2, "4 orders → 3 gaps → 2 checkable predictions");
  assert.equal(r.model.onTime, 1);
  assert.equal(r.model.late, 1);
  closeTo(r.model.medianSignedErrorDays, 20, "median of [0, +40]");
});

test("the open tail is counted, never dropped", async () => {
  // Two orders 30 days apart, the last one 200 days ago. The model predicted a
  // return at day -170 and they never came. That customer contributes NO closed
  // prediction, so a replay that only scores closed intervals would ignore the
  // clearest failure in the data.
  await order("gone@x.com", -230);
  await order("gone@x.com", -200);
  // A third order is needed for the customer to be replayable at all.
  await order("gone@x.com", -260);

  const r = await backtest.backtestReorder();
  assert.equal(r.openTail.noOrder, 1, "grace long expired with no order — that is a miss");
  assert.equal(r.openTail.pending, 0);
});

test("a fresh customer's open prediction is pending, not a failure", async () => {
  await order("fresh@x.com", -60);
  await order("fresh@x.com", -30);
  await order("fresh@x.com", 0); // last order today, median 30 → due in ~30 days
  const r = await backtest.backtestReorder();
  assert.equal(r.openTail.pending, 1);
  assert.equal(r.openTail.noOrder, 0, "still well inside the grace period");
});

test("the baseline is scored by the identical rule", async () => {
  // One customer on a 10-day cycle, one on a 100-day cycle. A single global
  // median cannot fit both, so per-customer cadence should win — and if it ever
  // stops winning, that is the finding, not a bug in the test.
  for (const d of [90, 80, 70, 60]) await order("fast@x.com", -d);
  for (const d of [800, 700, 600, 500]) await order("slow@x.com", -d);

  const r = await backtest.backtestReorder();
  assert.equal(r.predictions, 4, "2 customers x 2 checkable predictions");
  assert.ok(r.globalMedianGapDays != null);
  assert.ok(
    (r.model.onTimeRate ?? 0) > (r.baseline.onTimeRate ?? 0),
    `per-customer cadence (${r.model.onTimeRate}%) should beat one global number (${r.baseline.onTimeRate}%)`,
  );
});

test("the backtest buckets by the SAME function the app labels customers with", async () => {
  // The point of reorderConfidence storing no hit rate is that the rate is
  // measured here instead. That only holds if both sides agree on which band a
  // customer is in — so this replays a customer whose band is known by hand and
  // asserts the measurement landed in it.
  //
  // 5 orders 12 days apart. The band is recomputed at every step from what was
  // known THEN, which is the whole point — the same customer moves up the bands
  // as their history accumulates:
  //   prediction 1 (1 gap)  → low     (one gap measured 26.7% on time)
  //   prediction 2 (2 gaps) → medium
  //   prediction 3 (3 gaps) → high    (12d cycle ≤14 and ≥3 gaps)
  // If the bucketing used the FINAL state instead, all three would be "high".
  for (const d of [48, 36, 24, 12, 0]) await order("steady@x.com", -d);

  const r = await backtest.backtestReorder();
  assert.equal(r.predictions, 3, "5 orders → 4 gaps → 3 checkable predictions");

  const bands = Object.fromEntries(
    r.byConfidence.map((b) => [b.confidence, b.arm.onTime + b.arm.early + b.arm.late]),
  );
  assert.equal(bands.low, 1, "the first prediction had one gap to go on");
  assert.equal(bands.medium, 1);
  assert.equal(bands.high, 1, "only the last one clears both thresholds");
  assert.equal(
    Object.values(bands).reduce((a, b) => a + b, 0),
    r.predictions,
    "every scored prediction lands in exactly one band — none silently dropped",
  );

  // And the labels must be the real ones, not strings invented here.
  for (const b of r.byConfidence) {
    assert.ok(
      (scoring.REORDER_CONFIDENCES as readonly string[]).includes(b.confidence),
      `band '${b.confidence}' is not one of REORDER_CONFIDENCES`,
    );
  }
});

test("confidence bands separate a weekly clinic from a quarterly one", async () => {
  // The finding this whole band system exists for: same judging rule, wildly
  // different reliability. Weekly buyer with 5 orders → high. Quarterly buyer
  // with 5 orders (median 120d) → low, however regular they look.
  for (const d of [28, 21, 14, 7, 0]) await order("weekly@x.com", -d);
  for (const d of [480, 360, 240, 120, 0]) await order("quarterly@x.com", -d);

  const r = await backtest.backtestReorder();
  const high = r.byConfidence.find((b) => b.confidence === "high");
  const low = r.byConfidence.find((b) => b.confidence === "low");
  assert.ok(high && high.arm.onTime > 0, "the weekly clinic reaches high confidence");
  assert.ok(low && low.arm.onTime + low.arm.early + low.arm.late > 0, "the quarterly one is scored as low");
  assert.equal(
    scoring.reorderConfidence(120, 5),
    "low",
    "a 120-day cycle is low confidence no matter how many orders — cycle length is the driver",
  );
  assert.equal(scoring.reorderConfidence(7, 5), "high");
  assert.equal(
    scoring.reorderConfidence(7, 2),
    "low",
    "a single observed gap measured 26.7% on time — that is low however short the cycle looks",
  );
  assert.equal(scoring.reorderConfidence(null, 9), "none", "no median = no prediction = 'none', never 'low'");
});

test("customers with too little history are skipped and counted", async () => {
  await order("solo@x.com", -10);
  await order("pair@x.com", -40);
  await order("pair@x.com", -10);
  const r = await backtest.backtestReorder();
  assert.equal(r.customersReplayed, 0, "neither has the 3 orders a checkable replay needs");
  assert.equal(r.customersSkipped, 2);
  assert.equal(r.predictions, 0);
});

/* ------------------------------------------------------------------ */
/* source-of-truth coherence                                           */
/* ------------------------------------------------------------------ */

test("every kind snapshot writes is in PREDICTION_KINDS", async () => {
  // The prune derives its index-using filter from this list. A kind added to
  // snapshotPredictions but not to the list would log forever and never be
  // pruned — the hand-copied-list defect, caught here instead of in two years.
  await metric({ key: "a@x.com", lastOrderDaysAgo: 10, medianDays: 30, predictedInDays: 20, churn: 40, clv: 500 });
  await log.snapshotPredictions();

  const { rows } = await pg.query<{ kind: string }>(`SELECT DISTINCT kind FROM prediction_log`);
  assert.ok(rows.length >= 3, "the seed should exercise all three kinds");
  for (const r of rows) {
    assert.ok(
      (log.PREDICTION_KINDS as readonly string[]).includes(r.kind),
      `kind '${r.kind}' is written but missing from PREDICTION_KINDS`,
    );
  }
});

test("pruning keeps open claims and drops only old settled ones", async () => {
  await pg.query(
    `INSERT INTO prediction_log (customer_key, kind, anchor, due_at, resolved_at, outcome)
     VALUES ('old@x.com','reorder_date','a', now(), now() - interval '900 days', 'on_time'),
            ('recent@x.com','reorder_date','b', now(), now() - interval '10 days', 'on_time'),
            ('open@x.com','reorder_date','c', now() - interval '900 days', NULL, NULL)`,
  );
  const n = await log.prunePredictionLog(730);
  assert.equal(n, 1, "only the settled 900-day-old row");
  const { rows } = await pg.query<{ customer_key: string }>(`SELECT customer_key FROM prediction_log ORDER BY 1`);
  assert.deepEqual(rows.map((r) => r.customer_key), ["open@x.com", "recent@x.com"]);
});
