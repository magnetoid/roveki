"use client";

import { useState } from "react";
import { RiBarChartLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import type { PredictionAccuracy } from "@/lib/analytics/predictions/accuracy";
import type { BacktestResult } from "@/lib/analytics/predictions/backtest";
import { appLocale } from "@/lib/format";

interface Payload {
  accuracy: PredictionAccuracy;
  backtest: BacktestResult;
}

const pct = (n: number | null | undefined) => (n == null ? "—" : `${n.toFixed(1)}%`);
const days = (n: number | null | undefined) => (n == null ? "—" : `${n.toFixed(1)} days`);
const int = (n: number | null | undefined) => (n == null ? "—" : n.toLocaleString());

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-19 leading-none font-semibold tracking-[-0.02em] tabular-nums">{value}</div>
      {hint ? <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

/**
 * "Are the app's forecasts any good?" — the screen that makes them falsifiable.
 *
 * Two instruments, deliberately kept apart because they answer different
 * questions and only one of them can answer anything today:
 *
 *  - the **backtest**, replaying the model over every past order, which is where
 *    a real verdict comes from right now;
 *  - the **forward log**, which is the honest ongoing instrument but says
 *    nothing until predictions made today come due.
 *
 * Wherever a rate is shown, what it excludes is shown beside it. A model scored
 * only on the customers who came back is a model scored on the cases it got
 * right, and this panel exists precisely to stop that reading.
 */
export function PredictionAccuracyPanel() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<Payload | null>(null);

  async function run() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/predictions");
      const d = (await res.json().catch(() => ({}))) as Partial<Payload> & { error?: string };
      if (!res.ok || !d.accuracy || !d.backtest) throw new Error(d.error ?? "Could not score the forecasts");
      setData(d as Payload);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not score the forecasts");
    } finally {
      setLoading(false);
    }
  }

  const b = data?.backtest;
  const a = data?.accuracy;
  const tail = b ? b.openTail.pending + b.openTail.noOrder : 0;
  const beatsBaseline =
    b && b.model.onTimeRate != null && b.baseline.onTimeRate != null
      ? b.model.onTimeRate - b.baseline.onTimeRate
      : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={run} disabled={loading}>
          {loading ? <RiLoader4Line className="size-4 animate-spin" /> : <RiBarChartLine className="size-4" />}
          {loading ? "Scoring…" : "Score the forecasts"}
        </Button>
        {b ? (
          <span className="text-xs text-muted-foreground">
            replayed {int(b.predictions)} past predictions across {int(b.customersReplayed)} customers
          </span>
        ) : null}
      </div>

      {error ? <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p> : null}

      {b && a ? (
        <div className="space-y-5">
          {/* --- the backtest: today's answer --- */}
          <section className="space-y-2">
            <h4 className="text-sm font-medium">Reorder dates, replayed over {int(b.ordersScanned)} past orders</h4>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <Stat
                label="Predicted date was right"
                value={pct(b.model.onTimeRate)}
                hint={`within ${"¼"} of each customer's own cycle`}
              />
              <Stat
                label="…vs one number for everyone"
                value={pct(b.baseline.onTimeRate)}
                hint={
                  beatsBaseline == null
                    ? undefined
                    : beatsBaseline > 0
                      ? `per-customer cadence wins by ${beatsBaseline.toFixed(1)} points`
                      : `per-customer cadence adds nothing`
                }
              />
              <Stat label="Typical miss" value={days(b.model.medianAbsErrorDays)} hint={`worst 10%: ${days(b.model.p90AbsErrorDays)}`} />
              <Stat
                label="Bias"
                value={days(b.model.medianSignedErrorDays)}
                hint={
                  b.model.medianSignedErrorDays == null
                    ? undefined
                    : b.model.medianSignedErrorDays < 0
                      ? "customers return sooner than predicted"
                      : "customers return later than predicted"
                }
              />
            </div>
            <p className="text-xs text-muted-foreground">
              The comparison is the point: the same judging rule is applied to a constant predictor — every customer
              reorders after the store-wide median gap of {days(b.globalMedianGapDays)}. If per-customer cadence cannot
              beat one number applied to everybody, the modelling is not earning its place.
            </p>
          </section>

          {/* --- per band: the measured rate behind the label a customer carries --- */}
          {b.byConfidence.length > 0 ? (
            <section className="space-y-2">
              <h4 className="text-sm font-medium">What each confidence label is actually worth</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-13">
                  <thead>
                    <tr className="border-b bg-muted/40 text-left text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
                      <th className="py-1.5 pr-3">Confidence</th>
                      <th className="py-1.5 pr-3">Predicted date was right</th>
                      <th className="py-1.5 pr-3">Typical miss</th>
                      <th className="py-1.5">Share of predictions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {b.byConfidence.map((row) => (
                      <tr key={row.confidence} className="border-b last:border-0">
                        <td className="py-1.5 pr-3 capitalize">{row.confidence}</td>
                        <td className="py-1.5 pr-3 tabular-nums">{pct(row.arm.onTimeRate)}</td>
                        <td className="py-1.5 pr-3 tabular-nums">{days(row.arm.medianAbsErrorDays)}</td>
                        <td className="py-1.5 tabular-nums">{row.share.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted-foreground">
                These rates are measured here, not written into the code — the same function that labels a customer
                &ldquo;high&rdquo; on their contact page buckets this table, so the label and its track record cannot
                drift apart. If a band stops earning its name, this is where it shows.
              </p>
            </section>
          ) : null}

          {/* --- the open tail: the part that is easy to hide --- */}
          <section className="space-y-2">
            <h4 className="text-sm font-medium">Predictions that are live right now</h4>
            <div className="grid gap-2 sm:grid-cols-3">
              <Stat label="Still plausible" value={int(b.openTail.pending)} hint="inside the grace period" />
              <Stat
                label="Overdue with no order"
                value={int(b.openTail.noOrder)}
                hint={tail ? `${((b.openTail.noOrder / tail) * 100).toFixed(1)}% of live predictions` : undefined}
              />
              <Stat
                label="Not scored at all"
                value={int(b.customersSkipped)}
                hint="fewer than 3 orders — no cadence to model"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              These customers are counted here rather than left out of the accuracy above. They are the ones the app
              told someone to chase, and they are also the ones the model is worst on — dropping them would score it
              only on the people who came back anyway.
            </p>
          </section>

          {/* --- the forward log: honest about having no answer yet --- */}
          <section className="space-y-2">
            <h4 className="text-sm font-medium">Forecasts logged since this started</h4>
            <div className="grid gap-2 sm:grid-cols-3">
              <Stat
                label="Reorder dates"
                value={
                  a.reorder.resolved > 0
                    ? `${pct(a.reorder.onTimeRate)} right`
                    : `${int(a.reorder.pending)} waiting`
                }
                hint={
                  a.reorder.resolved > 0
                    ? `${int(a.reorder.resolved)} judged · ${int(a.reorder.noOrder)} never returned`
                    : "no verdicts yet — a reorder cycle has to pass"
                }
              />
              <Stat
                label="Churn risk (90 days)"
                value={
                  a.churn.resolved > 0
                    ? `Brier ${a.churn.brier?.toFixed(3) ?? "—"}`
                    : `${int(a.churn.pending)} waiting`
                }
                hint={
                  a.churn.resolved > 0
                    ? `baseline to beat: ${a.churn.baselineBrier?.toFixed(3) ?? "—"} · ${pct(a.churn.observedLapseRate)} actually lapsed`
                    : "first verdicts 90 days after the first log"
                }
              />
              <Stat
                label="12-month value"
                value={a.clv.resolved > 0 ? `${pct(a.clv.medianAbsErrorPct)} out` : `${int(a.clv.pending)} waiting`}
                hint={
                  a.clv.resolved > 0
                    ? `predicted ${int(a.clv.totalPredicted)} · actual ${int(a.clv.totalActual)}`
                    : a.clv.firstAnswerAt
                      ? `first answer ${new Date(a.clv.firstAnswerAt).toLocaleDateString(appLocale(), { month: "long", year: "numeric" })}`
                      : "nothing logged yet"
                }
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Scored on {int(a.coverage.scored)} customers with a real reorder cadence. The other{" "}
              {int(a.coverage.notScored)} are deliberately excluded: without two orders and a stable gap the model has
              nothing to work from, and counting near-certain &ldquo;they won&rsquo;t be back&rdquo; calls would make
              every figure above look better than it is.
            </p>
          </section>

          {/* --- calibration, once there is anything to calibrate --- */}
          {a.churn.buckets.length > 0 ? (
            <section className="space-y-2">
              <h4 className="text-sm font-medium">Is the churn risk believable?</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-13">
                  <thead>
                    <tr className="border-b bg-muted/40 text-left text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
                      <th className="py-1.5 pr-3">Risk the app gave</th>
                      <th className="py-1.5 pr-3">Customers</th>
                      <th className="py-1.5 pr-3">Average score</th>
                      <th className="py-1.5">Actually lapsed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {a.churn.buckets.map((row) => (
                      <tr key={row.label} className="border-b last:border-0">
                        <td className="py-1.5 pr-3 tabular-nums">{row.label}</td>
                        <td className="py-1.5 pr-3 tabular-nums">{int(row.n)}</td>
                        <td className="py-1.5 pr-3 tabular-nums">{row.meanPredicted.toFixed(0)}</td>
                        <td className="py-1.5 tabular-nums">{row.observedLapseRate.toFixed(0)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted-foreground">
                The last two columns should match. Where the score is higher than the lapse rate the app is crying
                wolf; where it is lower it is missing people who are about to go.
              </p>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
