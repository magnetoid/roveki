"use client";

import { useState } from "react";
import {
  RiSparkling2Line,
  RiArrowUpSLine,
  RiArrowDownSLine,
  RiAlertLine,
  RiRefreshLine,
  RiLoader4Line,
} from "@/lib/icons/remix-shim";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { StoreInsightsData, InsightNarrative } from "@/lib/analytics/insights-ai";

const GOOD_WHEN_UP: Record<string, boolean> = {
  revenue: true,
  orders: true,
  aov: true,
  new_customers: true,
  refund_rate: false,
};

function DeltaPill({ metricKey, delta }: { metricKey: string; delta: number | null }) {
  if (delta === null) {
    return <span className="rounded-full bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">new</span>;
  }
  const up = delta >= 0;
  const good = GOOD_WHEN_UP[metricKey] ? up : !up;
  const Icon = up ? RiArrowUpSLine : RiArrowDownSLine;
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums",
        good
          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
          : "bg-rose-500/10 text-rose-700 dark:text-rose-400",
      )}
    >
      <Icon className="size-3" />
      {Math.abs(Math.round(delta))}%
    </span>
  );
}

/**
 * "What changed & why" for the selected Overview period. Deterministic metric
 * deltas and anomaly flags render instantly from server-computed `data`; the AI
 * reading (headline + body + things to watch) streams in from
 * /api/insights/narrative, which itself falls back to a templated narrative when
 * AI is unconfigured. No number here is invented — the LLM only phrases figures
 * computed in SQL.
 */
export function StoreInsights({
  data,
  currency,
  from,
  to,
}: {
  data: StoreInsightsData;
  currency: string;
  from?: string;
  to?: string;
}) {
  const [nar, setNar] = useState<InsightNarrative | null>(null);
  const [loading, setLoading] = useState(false);

  // The AI reading is ON-DEMAND (the "Generate" button) so simply viewing the
  // Store Pulse page never spends AI tokens. Clear a stale reading when the period
  // changes using the "adjust state on prop change during render" pattern (no
  // effect, no auto-fetch); the deterministic chips below always render for free.
  const periodKey = `${from ?? ""}|${to ?? ""}`;
  const [seenPeriod, setSeenPeriod] = useState(periodKey);
  if (seenPeriod !== periodKey) {
    setSeenPeriod(periodKey);
    setNar(null);
    setLoading(false);
  }

  async function generate(refresh = false) {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (from) qs.set("from", from);
      if (to) qs.set("to", to);
      if (refresh) qs.set("refresh", "1");
      const res = await fetch(`/api/insights/narrative?${qs.toString()}`);
      const d = (await res.json().catch(() => ({}))) as { narrative?: InsightNarrative };
      if (d.narrative) setNar(d.narrative);
    } catch {
      /* leave nar null; deterministic chips still render */
    } finally {
      setLoading(false);
    }
  }

  // Follow the app-wide "Show pennies" setting (formatCurrency's default) rather
  // than forcing whole pounds, so these figures match money everywhere else.
  const money = (v: number) => formatCurrency(v, currency);
  if (!data.hasData) return null;

  // Watch items: prefer the AI's (loaded), else derive instantly from anomalies.
  const watch =
    nar?.watch && nar.watch.length
      ? nar.watch
      : data.anomalies.map((a) => {
          const val = a.money ? money(a.value) : formatNumber(a.value);
          const base = a.money ? money(a.median) : formatNumber(a.median);
          return `${a.label} looks unusually ${a.direction} this week (${val} vs a typical ${base}).`;
        });

  return (
    <Card className="animate-rise border-primary/20 bg-gradient-to-b from-primary/[0.04] to-transparent">
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center gap-2">
          <span className="flex size-6 items-center justify-center rounded-md bg-primary/10 text-primary">
            <RiSparkling2Line className="size-3.5" />
          </span>
          <span className="text-sm font-semibold">What changed</span>
          <span className="text-[11px] text-muted-foreground">
            last {data.window.days} days vs prior {data.window.days}
          </span>
          <div className="ml-auto flex items-center gap-2">
            {nar && !nar.ai ? (
              <span className="text-[11px] text-muted-foreground">rules-based</span>
            ) : nar?.ai ? (
              <span className="text-[11px] text-muted-foreground">AI reading</span>
            ) : null}
            {nar ? (
              <Button variant="ghost" size="icon-xs" onClick={() => generate(true)} disabled={loading} title="Regenerate">
                {loading ? <RiLoader4Line className="size-3.5 animate-spin" /> : <RiRefreshLine className="size-3.5" />}
              </Button>
            ) : null}
          </div>
        </div>

        {/* Deterministic metric deltas — instant */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {data.metrics.map((m) => (
            <div key={m.key} className="rounded-lg border bg-card/60 p-2">
              <div className="text-[11px] text-muted-foreground">{m.label}</div>
              <div className="mt-0.5 flex items-center justify-between gap-1">
                <span className="text-sm font-semibold tabular-nums">
                  {m.unit === "percent"
                    ? `${m.current.toFixed(1)}%`
                    : m.money
                      ? money(m.current)
                      : formatNumber(m.current)}
                </span>
                <DeltaPill metricKey={m.key} delta={m.deltaPct} />
              </div>
            </div>
          ))}
        </div>

        {/* AI reading */}
        {loading && !nar ? (
          <div className="space-y-1.5">
            <div className="h-3.5 w-2/3 animate-pulse rounded bg-muted" />
            <div className="h-3 w-full animate-pulse rounded bg-muted" />
            <div className="h-3 w-4/5 animate-pulse rounded bg-muted" />
          </div>
        ) : nar ? (
          <div>
            <p className="text-sm font-medium">{nar.headline}</p>
            {nar.body ? <p className="mt-1 text-sm text-muted-foreground">{nar.body}</p> : null}
          </div>
        ) : (
          <Button variant="outline" size="sm" onClick={() => generate(false)} disabled={loading} className="gap-1.5">
            <RiSparkling2Line className="size-3.5" /> Generate AI reading
          </Button>
        )}

        {/* Things to look at */}
        {watch.length > 0 ? (
          <div className="space-y-1 border-t pt-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <RiAlertLine className="size-3.5" /> Things to look at
            </div>
            <ul className="space-y-1">
              {watch.map((w, i) => (
                <li key={i} className="flex gap-1.5 text-sm">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-amber-500" />
                  <span>{w}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
