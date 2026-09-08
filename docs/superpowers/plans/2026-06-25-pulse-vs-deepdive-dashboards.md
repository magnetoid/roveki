# Pulse vs. Deep-dive Dashboards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Differentiate `/` (Overview → "Store Pulse") and `/analytics` (Dashboard → "Intelligence Workspace") so each shows distinct data with distinct chart types, drawing on the full data model.

**Architecture:** Add a reusable chart toolkit (7 vendored components, no new npm deps), two thin data-query modules (`pulse.ts`, `deepdive.ts`), then rebuild the two pages to consume them. Correctness-critical data shaping lives in small pure helpers that are unit-tested; SQL/components/pages are verified by typecheck + build + guard + render.

**Tech Stack:** Next.js 16 (App Router, server components, `force-dynamic`), React 19, Tailwind v4, Recharts ^3.8, Neon/PGlite via the dual-mode client (`getClient().query` raw SQL, `getDb()` Drizzle), node:test (`node --import tsx --test`).

## Global Constraints

- No new npm dependency (Recharts ^3.8 already present; **no map library** — geography is a bar list).
- Money columns are `numeric(14,4)` returned as strings; cast in SQL with `::numeric ... ::float8` and `Number()` in TS.
- Paid-order filter uses `defaultAnalyticsConfig.paidStatuses` (import from `@/lib/analytics/config`).
- Time bucketing uses Postgres `date_trunc` / `make_interval`; no `Date.now()` in SQL — use `now()`.
- Every widget renders a graceful empty state ("No data yet.") — no widget throws.
- Client chart components start with `"use client"`; server-renderable ones (CohortHeatmap, FunnelChart, Histogram, LeaderboardTable, ActivityFeed) do not.
- Tests: pure helpers only, in `*.test.ts` next to the source, run with `pnpm test`.
- Per-task gate where no unit test applies: `npx tsc --noEmit` + `pnpm build` clean + `torsor guard <changed files>` reports no drift.
- Commit after each task. End commit messages with the Co-Authored-By trailer used in this repo.

---

## File Structure

**Create:**
- `src/lib/analytics/chart-utils.ts` — pure shaping helpers (`deltaPct`, `binValues`, `cohortMatrix`, `classifyWeeks`, `heatColor`) + `chart-utils.test.ts`
- `src/components/tremor/spark-kpi.tsx` — KPI card with sparkline + Δ (client)
- `src/components/tremor/line-chart.tsx` — multi-series line (client)
- `src/components/tremor/cohort-heatmap.tsx` — grid heatmap (server)
- `src/components/tremor/funnel-chart.tsx` — funnel (server)
- `src/components/tremor/histogram.tsx` — binned bars (server)
- `src/components/tremor/leaderboard-table.tsx` — ranked rows + inline bar (server)
- `src/components/analytics/activity-feed.tsx` — timeline list (server)
- `src/components/analytics/period-selector.tsx` — `?days` selector (client)
- `src/lib/analytics/pulse.ts` — Store-Pulse queries
- `src/lib/analytics/deepdive.ts` — Intelligence-Workspace queries

**Modify:**
- `src/app/page.tsx` — rebuild as Store Pulse
- `src/app/analytics/page.tsx` — rebuild as Intelligence Workspace

---

## Task 1: Pure chart-shaping helpers (TDD)

**Files:**
- Create: `src/lib/analytics/chart-utils.ts`
- Test: `src/lib/analytics/chart-utils.test.ts`

**Interfaces:**
- Produces:
  - `deltaPct(current: number, prior: number): number | null` — `null` when prior is 0.
  - `binValues(values: number[], binCount: number): { label: string; count: number }[]` — equal-width bins over [min,max]; empty input → `[]`.
  - `heatColor(ratio: number): string` — ratio 0..1 → an `rgb(...)` string (light→primary).
  - `cohortMatrix(rows: { cohort: string; period: number; value: number }[], base: Record<string, number>): { cohort: string; baseCount: number; cells: (number | null)[] }[]` — pivots long rows into a per-cohort array of retention ratios (value/base), max period inferred.

- [ ] **Step 1: Write the failing tests**

```ts
// src/lib/analytics/chart-utils.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { deltaPct, binValues, heatColor, cohortMatrix } from "./chart-utils";

test("deltaPct computes percentage change", () => {
  assert.equal(deltaPct(120, 100), 20);
  assert.equal(deltaPct(80, 100), -20);
});

test("deltaPct returns null when prior is zero", () => {
  assert.equal(deltaPct(50, 0), null);
});

test("binValues buckets into equal-width bins", () => {
  const bins = binValues([1, 2, 3, 10], 3);
  assert.equal(bins.length, 3);
  assert.equal(bins.reduce((s, b) => s + b.count, 0), 4);
});

test("binValues returns [] for empty input", () => {
  assert.deepEqual(binValues([], 5), []);
});

test("heatColor returns an rgb string within range", () => {
  assert.match(heatColor(0), /^rgb\(/);
  assert.match(heatColor(1), /^rgb\(/);
});

test("cohortMatrix pivots long rows into ratios", () => {
  const m = cohortMatrix(
    [
      { cohort: "2026-01", period: 0, value: 10 },
      { cohort: "2026-01", period: 1, value: 5 },
    ],
    { "2026-01": 10 },
  );
  assert.equal(m[0].cohort, "2026-01");
  assert.equal(m[0].baseCount, 10);
  assert.equal(m[0].cells[0], 1);
  assert.equal(m[0].cells[1], 0.5);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm test`
Expected: FAIL — `Cannot find module './chart-utils'`.

- [ ] **Step 3: Implement the helpers**

```ts
// src/lib/analytics/chart-utils.ts
export function deltaPct(current: number, prior: number): number | null {
  if (!prior) return null;
  return Math.round(((current - prior) / prior) * 100);
}

export function binValues(values: number[], binCount: number): { label: string; count: number }[] {
  if (values.length === 0 || binCount < 1) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min === max) return [{ label: `${Math.round(min)}`, count: values.length }];
  const width = (max - min) / binCount;
  const bins = Array.from({ length: binCount }, (_, i) => ({
    label: `${Math.round(min + i * width)}–${Math.round(min + (i + 1) * width)}`,
    count: 0,
  }));
  for (const v of values) {
    const idx = Math.min(binCount - 1, Math.floor((v - min) / width));
    bins[idx].count++;
  }
  return bins;
}

export function heatColor(ratio: number): string {
  const r = Math.max(0, Math.min(1, ratio));
  // light slate (245,247,250) → primary blue (37,99,235)
  const mix = (a: number, b: number) => Math.round(a + (b - a) * r);
  return `rgb(${mix(245, 37)}, ${mix(247, 99)}, ${mix(250, 235)})`;
}

export interface CohortRow {
  cohort: string;
  baseCount: number;
  cells: (number | null)[];
}

export function cohortMatrix(
  rows: { cohort: string; period: number; value: number }[],
  base: Record<string, number>,
): CohortRow[] {
  const cohorts = [...new Set(rows.map((r) => r.cohort))].sort();
  const maxPeriod = rows.reduce((m, r) => Math.max(m, r.period), 0);
  return cohorts.map((cohort) => {
    const baseCount = base[cohort] ?? 0;
    const cells: (number | null)[] = Array.from({ length: maxPeriod + 1 }, () => null);
    for (const r of rows.filter((x) => x.cohort === cohort)) {
      cells[r.period] = baseCount ? r.value / baseCount : null;
    }
    return { cohort, baseCount, cells };
  });
}
```

- [ ] **Step 4: Run to verify pass**

Run: `pnpm test`
Expected: PASS (all chart-utils tests + existing scoring tests green).

- [ ] **Step 5: Commit**

```bash
git add src/lib/analytics/chart-utils.ts src/lib/analytics/chart-utils.test.ts
git commit -m "feat(analytics): pure chart-shaping helpers (deltaPct, binValues, heatColor, cohortMatrix)" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: Server-renderable display components (Histogram, FunnelChart, LeaderboardTable)

**Files:**
- Create: `src/components/tremor/histogram.tsx`, `src/components/tremor/funnel-chart.tsx`, `src/components/tremor/leaderboard-table.tsx`

**Interfaces:**
- Consumes: `binValues` (Task 1) is used by callers, not here — Histogram receives pre-binned `{label,count}[]`.
- Produces:
  - `Histogram({ data, color? }: { data: { label: string; count: number }[]; color?: string })`
  - `FunnelChart({ data, valueFormatter? }: { data: { label: string; value: number }[]; valueFormatter?: (n: number) => string })`
  - `LeaderboardTable({ rows, columns }: { rows: Record<string, string | number>[]; columns: { key: string; label: string; bar?: boolean; format?: (v: number) => string; align?: "left" | "right" }[] })`

- [ ] **Step 1: Implement Histogram**

```tsx
// src/components/tremor/histogram.tsx
export function Histogram({
  data,
  color = "#3b82f6",
}: {
  data: { label: string; count: number }[];
  color?: string;
}) {
  if (data.length === 0) return <p className="text-sm text-muted-foreground">No data.</p>;
  const max = Math.max(...data.map((d) => d.count), 1);
  return (
    <div>
      <div className="flex h-40 items-end gap-1">
        {data.map((d) => (
          <div key={d.label} className="group relative flex h-full flex-1 items-end" title={`${d.label}: ${d.count}`}>
            <div className="w-full rounded-t" style={{ height: `${Math.max(2, (d.count / max) * 100)}%`, background: color, opacity: 0.85 }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1">
        {data.map((d) => (
          <div key={d.label} className="flex-1 truncate text-center text-[10px] text-muted-foreground">{d.label}</div>
        ))}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Implement FunnelChart**

```tsx
// src/components/tremor/funnel-chart.tsx
export function FunnelChart({
  data,
  valueFormatter = (n) => n.toLocaleString(),
}: {
  data: { label: string; value: number }[];
  valueFormatter?: (n: number) => string;
}) {
  if (data.length === 0) return <p className="text-sm text-muted-foreground">No data.</p>;
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <ol className="space-y-1.5">
      {data.map((d, i) => {
        const pct = Math.max(4, (d.value / max) * 100);
        const conv = i > 0 && data[0].value ? Math.round((d.value / data[0].value) * 100) : 100;
        return (
          <li key={d.label} className="flex items-center gap-3">
            <span className="w-32 shrink-0 truncate text-sm">{d.label}</span>
            <div className="relative h-7 flex-1 rounded bg-muted/40">
              <div className="flex h-full items-center rounded bg-primary/80 px-2 text-xs font-medium text-primary-foreground" style={{ width: `${pct}%` }}>
                {valueFormatter(d.value)}
              </div>
            </div>
            <span className="w-10 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{conv}%</span>
          </li>
        );
      })}
    </ol>
  );
}
```

- [ ] **Step 3: Implement LeaderboardTable**

```tsx
// src/components/tremor/leaderboard-table.tsx
import { cn } from "@/lib/utils";

interface Column {
  key: string;
  label: string;
  bar?: boolean;
  format?: (v: number) => string;
  align?: "left" | "right";
}

export function LeaderboardTable({
  rows,
  columns,
}: {
  rows: Record<string, string | number>[];
  columns: Column[];
}) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">No data.</p>;
  const maxByKey: Record<string, number> = {};
  for (const c of columns) {
    if (c.bar) maxByKey[c.key] = Math.max(...rows.map((r) => Number(r[c.key]) || 0), 1);
  }
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b text-xs text-muted-foreground">
          <th className="py-1.5 pr-2 text-left font-medium">#</th>
          {columns.map((c) => (
            <th key={c.key} className={cn("py-1.5 px-2 font-medium", c.align === "right" ? "text-right" : "text-left")}>{c.label}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-b last:border-0">
            <td className="py-1.5 pr-2 text-xs tabular-nums text-muted-foreground">{i + 1}</td>
            {columns.map((c) => {
              const raw = r[c.key];
              const num = Number(raw) || 0;
              const text = c.format && typeof raw === "number" ? c.format(num) : String(raw ?? "—");
              return (
                <td key={c.key} className={cn("py-1.5 px-2", c.align === "right" ? "text-right tabular-nums" : "")}>
                  {c.bar ? (
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 rounded bg-primary/10" style={{ width: `${(num / (maxByKey[c.key] || 1)) * 100}%` }} />
                      <span className="relative">{text}</span>
                    </div>
                  ) : (
                    text
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
```

- [ ] **Step 4: Verify build + guard**

Run: `npx tsc --noEmit && pnpm build`
Expected: Compiled successfully; no type errors.
Run: `torsor guard src/components/tremor/histogram.tsx src/components/tremor/funnel-chart.tsx src/components/tremor/leaderboard-table.tsx`
Expected: "No drift from declared intent detected."

- [ ] **Step 5: Commit**

```bash
git add src/components/tremor/histogram.tsx src/components/tremor/funnel-chart.tsx src/components/tremor/leaderboard-table.tsx
git commit -m "feat(tremor): Histogram, FunnelChart, LeaderboardTable display components" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: CohortHeatmap (server) — also used for the RFM grid

**Files:**
- Create: `src/components/tremor/cohort-heatmap.tsx`

**Interfaces:**
- Consumes: `heatColor` (Task 1).
- Produces: `CohortHeatmap({ rows, colLabels, rowLabelKey?, valueFormatter? }: { rows: { label: string; baseCount?: number; cells: (number | null)[] }[]; colLabels: string[]; valueFormatter?: (ratio: number) => string })` — each cell colored by `heatColor(ratio)`; `null` cells blank.

- [ ] **Step 1: Implement CohortHeatmap**

```tsx
// src/components/tremor/cohort-heatmap.tsx
import { heatColor } from "@/lib/analytics/chart-utils";

export function CohortHeatmap({
  rows,
  colLabels,
  valueFormatter = (r) => `${Math.round(r * 100)}%`,
}: {
  rows: { label: string; baseCount?: number; cells: (number | null)[] }[];
  colLabels: string[];
  valueFormatter?: (ratio: number) => string;
}) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">No data.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="border-separate border-spacing-1 text-xs">
        <thead>
          <tr>
            <th className="text-left font-medium text-muted-foreground"> </th>
            {colLabels.map((c) => (
              <th key={c} className="px-1 text-center font-medium text-muted-foreground">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <td className="whitespace-nowrap pr-2 text-muted-foreground">
                {row.label}
                {row.baseCount != null ? <span className="ml-1 text-[10px]">({row.baseCount})</span> : null}
              </td>
              {row.cells.map((cell, i) => (
                <td key={i} className="h-7 w-10 rounded text-center tabular-nums" style={cell == null ? undefined : { background: heatColor(cell), color: cell > 0.55 ? "white" : "inherit" }}>
                  {cell == null ? "" : valueFormatter(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
```

- [ ] **Step 2: Verify build + guard**

Run: `npx tsc --noEmit && pnpm build`
Expected: Compiled successfully.
Run: `torsor guard src/components/tremor/cohort-heatmap.tsx`
Expected: no drift.

- [ ] **Step 3: Commit**

```bash
git add src/components/tremor/cohort-heatmap.tsx
git commit -m "feat(tremor): CohortHeatmap grid (retention + RFM)" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: SparkKpi + LineChart (client, Recharts)

**Files:**
- Create: `src/components/tremor/spark-kpi.tsx`, `src/components/tremor/line-chart.tsx`

**Interfaces:**
- Consumes: `deltaPct` (Task 1).
- Produces:
  - `SparkKpi({ label, value, spark, current, prior, accentClass? }: { label: string; value: string; spark: number[]; current: number; prior: number; accentClass?: string })` — shows value, a sparkline, and Δ% (green/red) computed via `deltaPct`.
  - `LineChart({ data, series, valueFormatter?, height? }: { data: Record<string, string | number>[]; series: { key: string; name: string; color: string }[]; valueFormatter?: (n: number) => string; height?: number })` — multi-series line; `data` rows keyed by `x` plus one key per series.

- [ ] **Step 1: Implement SparkKpi**

```tsx
// src/components/tremor/spark-kpi.tsx
"use client";
import { Area, AreaChart, ResponsiveContainer } from "recharts";
import { ArrowUpRight, ArrowDownRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { deltaPct } from "@/lib/analytics/chart-utils";

export function SparkKpi({
  label,
  value,
  spark,
  current,
  prior,
  accentClass,
}: {
  label: string;
  value: string;
  spark: number[];
  current: number;
  prior: number;
  accentClass?: string;
}) {
  const d = deltaPct(current, prior);
  const up = (d ?? 0) >= 0;
  const data = spark.map((y, i) => ({ i, y }));
  return (
    <div className={cn("relative overflow-hidden rounded-xl border bg-card p-4", accentClass && `before:absolute before:inset-y-0 before:left-0 before:w-1 before:content-[''] ${accentClass}`)}>
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="mt-1 flex items-end justify-between gap-2">
        <div className="text-2xl font-semibold tabular-nums">{value}</div>
        <div className="h-8 w-20">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 2, right: 0, left: 0, bottom: 0 }}>
              <Area type="monotone" dataKey="y" stroke={up ? "#10b981" : "#ef4444"} fill={up ? "#10b98122" : "#ef444422"} strokeWidth={1.5} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
      {d != null ? (
        <div className={cn("mt-0.5 flex items-center gap-0.5 text-xs", up ? "text-emerald-600" : "text-rose-600")}>
          {up ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />} {Math.abs(d)}% vs prior
        </div>
      ) : (
        <div className="mt-0.5 text-xs text-muted-foreground">—</div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Implement LineChart**

```tsx
// src/components/tremor/line-chart.tsx
"use client";
import { LineChart as ReLine, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";

function LineTooltip({ active, payload, label, valueFormatter }: { active?: boolean; payload?: Array<{ name?: string; value?: number; color?: string }>; label?: string; valueFormatter: (n: number) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border bg-popover px-2.5 py-1.5 text-xs shadow-md">
      <div className="font-medium">{label}</div>
      {payload.map((p, i) => (
        <div key={i} style={{ color: p.color }}>{p.name}: {valueFormatter(p.value ?? 0)}</div>
      ))}
    </div>
  );
}

export function LineChart({
  data,
  series,
  valueFormatter = (n) => n.toLocaleString(),
  height = 240,
}: {
  data: Record<string, string | number>[];
  series: { key: string; name: string; color: string }[];
  valueFormatter?: (n: number) => string;
  height?: number;
}) {
  if (data.length === 0) return <p className="text-sm text-muted-foreground">No data in range.</p>;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ReLine data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-border/60" />
        <XAxis dataKey="x" tickLine={false} axisLine={false} fontSize={11} tick={{ fill: "currentColor" }} className="text-muted-foreground" />
        <YAxis tickFormatter={valueFormatter} tickLine={false} axisLine={false} width={52} fontSize={11} tick={{ fill: "currentColor" }} className="text-muted-foreground" />
        <Tooltip content={<LineTooltip valueFormatter={valueFormatter} />} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        {series.map((s) => (
          <Line key={s.key} type="monotone" dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2} dot={false} />
        ))}
      </ReLine>
    </ResponsiveContainer>
  );
}
```

- [ ] **Step 3: Verify build + guard**

Run: `npx tsc --noEmit && pnpm build`
Expected: Compiled successfully.
Run: `torsor guard src/components/tremor/spark-kpi.tsx src/components/tremor/line-chart.tsx`
Expected: no drift.

- [ ] **Step 4: Commit**

```bash
git add src/components/tremor/spark-kpi.tsx src/components/tremor/line-chart.tsx
git commit -m "feat(tremor): SparkKpi + multi-series LineChart" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: Store-Pulse data layer (`pulse.ts`)

**Files:**
- Create: `src/lib/analytics/pulse.ts`

**Interfaces:**
- Consumes: `getClient` from `@/db`; `defaultAnalyticsConfig` from `@/lib/analytics/config`.
- Produces (all async):
  - `pulseKpis(): Promise<{ key: string; label: string; value: number; current: number; prior: number; spark: number[]; money: boolean }[]>`
  - `revenueOrdersTrend(days: number): Promise<{ x: string; revenue: number; orders: number }[]>`
  - `newVsReturning(weeks: number): Promise<{ x: string; new: number; returning: number }[]>`
  - `orderStatusMix(): Promise<{ name: string; value: number }[]>`
  - `salesChannelMix(): Promise<{ name: string; value: number }[]>`
  - `pushActivity(): Promise<{ segment: string; action: string; tagged: number; status: string; when: string | Date }[]>`
  - `riskHealth(): Promise<{ dueReorder: number; atRiskVip: number; lastSync: string | Date | null; lastSyncStatus: string | null }>`
  - `storeActivityFeed(limit: number): Promise<{ kind: string; title: string; detail: string | null; ts: string | Date }[]>`

**Implementation notes:** Use `const c = getClient()` then `await c.query(text, params)`. Paid statuses inline via `params` as a Postgres array: pass `cfg.paidStatuses` and filter `status = ANY($1)`. All numeric aggregates cast `::float8`/`::int`. First-order date derived from `min(date_created)` per `customer_metrics` is unavailable historically — use `woo_orders` grouped by `customer_id`/`billing email` is heavy; instead derive "new customer in week" from the **earliest paid order per customer_key** with a CTE.

- [ ] **Step 1: Implement the queries**

```ts
// src/lib/analytics/pulse.ts
import { getClient } from "@/db";
import { defaultAnalyticsConfig as cfg } from "@/lib/analytics/config";

const PAID = cfg.paidStatuses;

export async function revenueOrdersTrend(days: number): Promise<{ x: string; revenue: number; orders: number }[]> {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT to_char(date_trunc('week', date_created), 'YYYY-MM-DD') AS x,
            coalesce(sum(total::numeric),0)::float8 AS revenue,
            count(*)::int AS orders
       FROM woo_orders
      WHERE status = ANY($1) AND date_created >= now() - make_interval(days => $2)
      GROUP BY date_trunc('week', date_created)
      ORDER BY date_trunc('week', date_created)`,
    [PAID, days],
  );
  return (rows as { x: string; revenue: number; orders: number }[]).map((r) => ({ x: r.x.slice(5), revenue: Number(r.revenue), orders: Number(r.orders) }));
}

export async function newVsReturning(weeks: number): Promise<{ x: string; new: number; returning: number }[]> {
  const c = getClient();
  const { rows } = await c.query(
    `WITH firsts AS (
        SELECT customer_key, min(date_created) AS first_at
          FROM woo_orders WHERE status = ANY($1) GROUP BY customer_key
     ),
     o AS (
        SELECT w.customer_key, date_trunc('week', w.date_created) AS wk,
               (date_trunc('week', w.date_created) = date_trunc('week', f.first_at)) AS is_new
          FROM woo_orders w JOIN firsts f ON f.customer_key = w.customer_key
         WHERE w.status = ANY($1) AND w.date_created >= now() - make_interval(weeks => $2)
     )
     SELECT to_char(wk,'YYYY-MM-DD') AS x,
            count(*) FILTER (WHERE is_new)::int AS "new",
            count(*) FILTER (WHERE NOT is_new)::int AS returning
       FROM o GROUP BY wk ORDER BY wk`,
    [PAID, weeks],
  );
  return (rows as { x: string; new: number; returning: number }[]).map((r) => ({ x: r.x.slice(5), new: Number(r.new), returning: Number(r.returning) }));
}

export async function orderStatusMix(): Promise<{ name: string; value: number }[]> {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT coalesce(status,'unknown') AS name, count(*)::int AS value
       FROM woo_orders GROUP BY status ORDER BY count(*) DESC`,
    [],
  );
  return (rows as { name: string; value: number }[]).map((r) => ({ name: r.name, value: Number(r.value) }));
}

export async function salesChannelMix(): Promise<{ name: string; value: number }[]> {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT coalesce(nullif(created_via,''),'unknown') AS name, count(*)::int AS value
       FROM woo_orders WHERE status = ANY($1) GROUP BY created_via ORDER BY count(*) DESC`,
    [PAID],
  );
  return (rows as { name: string; value: number }[]).map((r) => ({ name: r.name, value: Number(r.value) }));
}

export async function pulseKpis() {
  const c = getClient();
  // 8 weekly buckets of revenue + orders + new customers for sparklines, plus current/prior 30d windows.
  const { rows: weekly } = await c.query(
    `SELECT to_char(date_trunc('week', date_created),'YYYY-MM-DD') AS wk,
            coalesce(sum(total::numeric),0)::float8 AS revenue, count(*)::int AS orders
       FROM woo_orders WHERE status = ANY($1) AND date_created >= now() - interval '8 weeks'
      GROUP BY 1 ORDER BY 1`,
    [PAID],
  );
  const { rows: win } = await c.query(
    `SELECT
       coalesce(sum(total::numeric) FILTER (WHERE date_created >= now() - interval '30 days'),0)::float8 AS rev_cur,
       coalesce(sum(total::numeric) FILTER (WHERE date_created >= now() - interval '60 days' AND date_created < now() - interval '30 days'),0)::float8 AS rev_prior,
       count(*) FILTER (WHERE date_created >= now() - interval '30 days')::int AS ord_cur,
       count(*) FILTER (WHERE date_created >= now() - interval '60 days' AND date_created < now() - interval '30 days')::int AS ord_prior
       FROM woo_orders WHERE status = ANY($1)`,
    [PAID],
  );
  const w = win[0] as Record<string, number>;
  const revSpark = (weekly as { revenue: number }[]).map((r) => Number(r.revenue));
  const ordSpark = (weekly as { orders: number }[]).map((r) => Number(r.orders));
  const aovCur = w.ord_cur ? w.rev_cur / w.ord_cur : 0;
  const aovPrior = w.ord_prior ? w.rev_prior / w.ord_prior : 0;
  return [
    { key: "revenue", label: "Revenue 30d", value: w.rev_cur, current: w.rev_cur, prior: w.rev_prior, spark: revSpark, money: true },
    { key: "orders", label: "Orders 30d", value: w.ord_cur, current: w.ord_cur, prior: w.ord_prior, spark: ordSpark, money: false },
    { key: "aov", label: "Avg order value", value: aovCur, current: aovCur, prior: aovPrior, spark: revSpark.map((r, i) => (ordSpark[i] ? r / ordSpark[i] : 0)), money: true },
  ];
}

export async function pushActivity() {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT coalesce(segment_slug, '#'||segment_id) AS segment, action,
            coalesce(tags_added,0)::int AS tagged, status, created_at AS when
       FROM omnisend_push_log ORDER BY created_at DESC LIMIT 8`,
    [],
  );
  return rows as { segment: string; action: string; tagged: number; status: string; when: string | Date }[];
}

export async function riskHealth() {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT
       count(*) FILTER (WHERE reorder_status IN ('overdue','due_soon'))::int AS due,
       count(*) FILTER (WHERE lifecycle_stage = 'at_risk' AND frequency_band ILIKE '%VIP%')::int AS at_risk_vip
       FROM customer_metrics`,
    [],
  );
  const { rows: sync } = await c.query(`SELECT started_at, status FROM sync_runs ORDER BY started_at DESC LIMIT 1`, []);
  const s = sync[0] as { started_at: string | Date; status: string } | undefined;
  const r = rows[0] as { due: number; at_risk_vip: number };
  return { dueReorder: Number(r.due), atRiskVip: Number(r.at_risk_vip), lastSync: s?.started_at ?? null, lastSyncStatus: s?.status ?? null };
}

export async function storeActivityFeed(limit: number) {
  const c = getClient();
  const { rows } = await c.query(
    `(SELECT 'order' AS kind, 'Order '||coalesce(number, id::text) AS title, status AS detail, date_created AS ts FROM woo_orders WHERE date_created IS NOT NULL ORDER BY date_created DESC LIMIT $1)
     UNION ALL (SELECT 'note', 'Note', left(body, 80), created_at FROM notes ORDER BY created_at DESC LIMIT $1)
     UNION ALL (SELECT 'task', 'Task: '||title, NULL, created_at FROM tasks ORDER BY created_at DESC LIMIT $1)
     UNION ALL (SELECT 'message', channel||' '||direction, left(body, 80), created_at FROM messages ORDER BY created_at DESC LIMIT $1)
     ORDER BY ts DESC LIMIT $1`,
    [limit],
  );
  return rows as { kind: string; title: string; detail: string | null; ts: string | Date }[];
}
```

- [ ] **Step 2: Smoke-test the queries against the DB**

Run (with `.env.local` pointing at the dev DB):
```bash
pnpm exec tsx -e '(async () => { const m = await import("./src/lib/analytics/pulse.ts"); console.log("kpis", (await m.pulseKpis()).length); console.log("trend", (await m.revenueOrdersTrend(90)).length); console.log("nvr", (await m.newVsReturning(12)).length); console.log("status", (await m.orderStatusMix()).length); console.log("channel", (await m.salesChannelMix()).length); console.log("risk", await m.riskHealth()); console.log("feed", (await m.storeActivityFeed(20)).length); })().catch(e=>{console.error(e);process.exit(1)})'
```
Expected: prints counts with no error (column names resolve). If a column name is wrong (e.g. `omnisend_push_log` columns), fix the SQL and re-run.

- [ ] **Step 3: Verify build + guard**

Run: `npx tsc --noEmit && pnpm build`; `torsor guard src/lib/analytics/pulse.ts`
Expected: compiled; no drift.

- [ ] **Step 4: Commit**

```bash
git add src/lib/analytics/pulse.ts
git commit -m "feat(analytics): Store-Pulse query layer (pulse.ts)" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 6: ActivityFeed component + rebuild Overview as Store Pulse

**Files:**
- Create: `src/components/analytics/activity-feed.tsx`
- Modify: `src/app/page.tsx`

**Interfaces:**
- Consumes: `pulse.ts` (Task 5), `SparkKpi`/`LineChart` (Task 4), `DonutChart` (existing).
- Produces: `ActivityFeed({ items }: { items: { kind: string; title: string; detail: string | null; ts: string | Date }[] })`.

- [ ] **Step 1: Implement ActivityFeed**

```tsx
// src/components/analytics/activity-feed.tsx
import { ShoppingBag, StickyNote, ListTodo, MessageSquare, Circle } from "lucide-react";
import { formatRelative } from "@/lib/format";

const ICON: Record<string, typeof Circle> = { order: ShoppingBag, note: StickyNote, task: ListTodo, message: MessageSquare };

export function ActivityFeed({ items }: { items: { kind: string; title: string; detail: string | null; ts: string | Date }[] }) {
  if (items.length === 0) return <p className="text-sm text-muted-foreground">No activity yet.</p>;
  return (
    <ol className="space-y-3">
      {items.map((it, i) => {
        const Icon = ICON[it.kind] ?? Circle;
        return (
          <li key={i} className="flex items-start gap-3">
            <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted"><Icon className="size-3.5 text-muted-foreground" /></span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-sm font-medium">{it.title}</span>
                <span className="text-xs text-muted-foreground">{formatRelative(it.ts)}</span>
              </div>
              {it.detail ? <p className="line-clamp-1 text-sm text-muted-foreground">{it.detail}</p> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
```

- [ ] **Step 2: Rebuild `src/app/page.tsx`** — keep the "not configured / getting started" branch unchanged; replace the data branch's KPI + lifecycle/RFM/spend section with the Store-Pulse widgets. Fetch in one `Promise.all`: `pulseKpis()`, `revenueOrdersTrend(90)`, `newVsReturning(12)`, `orderStatusMix()`, `salesChannelMix()`, `pushActivity()`, `riskHealth()`, `storeActivityFeed(20)`, `storeCurrency()`. Render:
  - a `SparkKpi` row (map `pulseKpis()`, money KPIs formatted via the currency formatter; append two non-spark `StatCard`s for `riskHealth().dueReorder` and tasks-due if desired);
  - `LineChart` for revenue+orders (`series` = revenue/orders, two colors);
  - `LineChart` for new-vs-returning;
  - two `DonutChart`s (order status, sales channel);
  - a push-activity card (small table from `pushActivity()`);
  - a `riskHealth` strip (`StatCard`s);
  - `ActivityFeed` from `storeActivityFeed(20)`.
  Use the currency formatter `new Intl.NumberFormat("en-GB",{style:"currency",currency,maximumFractionDigits:0})`.

- [ ] **Step 3: Verify**

Run: `npx tsc --noEmit && pnpm build`
Expected: compiled; `/` renders.
Run the dev server and load `/` with an admin cookie; confirm the new widgets render and empty states show on an empty DB.
Run: `torsor guard src/app/page.tsx src/components/analytics/activity-feed.tsx`

- [ ] **Step 4: Commit**

```bash
git add src/app/page.tsx src/components/analytics/activity-feed.tsx
git commit -m "feat(overview): rebuild as Store Pulse (sparkline KPIs, trends, mixes, activity feed)" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 7: Intelligence-Workspace data layer (`deepdive.ts`)

**Files:**
- Create: `src/lib/analytics/deepdive.ts`

**Interfaces:**
- Consumes: `getClient`, `cfg.paidStatuses`, `binValues`/`cohortMatrix` (Task 1).
- Produces (all async): `retentionCohorts(): Promise<{ rows: { label: string; baseCount: number; cells: (number|null)[] }[]; colLabels: string[] }>`, `acquisitionByMonth(): Promise<{ x: string; y: number }[]>`, `cadenceHistogram(): Promise<{ label: string; count: number }[]>`, `aovHistogram(): Promise<{ label: string; count: number }[]>`, `productLeaderboard(limit: number): Promise<Record<string, string|number>[]>`, `brandPerformance(): Promise<{ name: string; value: number }[]>`, `profitabilityTotals(): Promise<{ discounts: number; refunds: number; net: number }>`, `topCustomers(limit: number): Promise<Record<string, string|number>[]>`, `regionBreakdown(): Promise<{ name: string; value: number }[]>`, `rfmGrid(): Promise<{ rows: { label: string; cells: (number|null)[] }[]; colLabels: string[] }>`.

- [ ] **Step 1: Implement the queries** (raw SQL via `getClient`; `cadenceHistogram`/`aovHistogram` pull the raw values then call `binValues(values, 8)`; `retentionCohorts` runs the cohort SQL then `cohortMatrix(rows, base)`). Full code:

```ts
// src/lib/analytics/deepdive.ts
import { getClient } from "@/db";
import { defaultAnalyticsConfig as cfg } from "@/lib/analytics/config";
import { binValues, cohortMatrix } from "@/lib/analytics/chart-utils";

const PAID = cfg.paidStatuses;

export async function retentionCohorts() {
  const c = getClient();
  const { rows: base } = await c.query(
    `SELECT to_char(date_trunc('month', first_at),'YYYY-MM') AS cohort, count(*)::int AS n FROM (
        SELECT customer_key, min(date_created) AS first_at FROM woo_orders WHERE status = ANY($1) GROUP BY customer_key
     ) f WHERE first_at >= now() - interval '12 months' GROUP BY 1 ORDER BY 1`,
    [PAID],
  );
  const { rows: cells } = await c.query(
    `WITH firsts AS (SELECT customer_key, min(date_created) AS first_at FROM woo_orders WHERE status = ANY($1) GROUP BY customer_key)
     SELECT to_char(date_trunc('month', f.first_at),'YYYY-MM') AS cohort,
            (extract(year from age(date_trunc('month', w.date_created), date_trunc('month', f.first_at)))*12
             + extract(month from age(date_trunc('month', w.date_created), date_trunc('month', f.first_at))))::int AS period,
            count(distinct w.customer_key)::int AS value
       FROM woo_orders w JOIN firsts f ON f.customer_key = w.customer_key
      WHERE w.status = ANY($1) AND f.first_at >= now() - interval '12 months'
      GROUP BY 1,2`,
    [PAID],
  );
  const baseMap = Object.fromEntries((base as { cohort: string; n: number }[]).map((b) => [b.cohort, Number(b.n)]));
  const matrix = cohortMatrix(cells as { cohort: string; period: number; value: number }[], baseMap);
  const maxPeriod = matrix.reduce((m, r) => Math.max(m, r.cells.length), 0);
  return {
    rows: matrix.map((r) => ({ label: r.cohort, baseCount: r.baseCount, cells: r.cells })),
    colLabels: Array.from({ length: maxPeriod }, (_, i) => `M${i}`),
  };
}

export async function acquisitionByMonth() {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT to_char(date_trunc('month', first_at),'YYYY-MM') AS x, count(*)::int AS y FROM (
        SELECT customer_key, min(date_created) AS first_at FROM woo_orders WHERE status = ANY($1) GROUP BY customer_key
     ) f WHERE first_at >= now() - interval '12 months' GROUP BY 1 ORDER BY 1`,
    [PAID],
  );
  return (rows as { x: string; y: number }[]).map((r) => ({ x: r.x.slice(2), y: Number(r.y) }));
}

export async function cadenceHistogram() {
  const c = getClient();
  const { rows } = await c.query(`SELECT median_cycle_days::float8 AS v FROM product_replenishment WHERE median_cycle_days IS NOT NULL`, []);
  return binValues((rows as { v: number }[]).map((r) => Number(r.v)), 8);
}

export async function aovHistogram() {
  const c = getClient();
  const { rows } = await c.query(`SELECT aov::float8 AS v FROM customer_metrics WHERE aov IS NOT NULL AND aov::numeric > 0`, []);
  return binValues((rows as { v: number }[]).map((r) => Number(r.v)), 8);
}

export async function productLeaderboard(limit: number) {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT pr.name AS product, pr.units_sold::int AS units, pr.revenue::float8 AS revenue,
            CASE WHEN pr.buyers_count > 0 THEN round(100.0 * pr.repeat_buyers_count / pr.buyers_count)::int ELSE 0 END AS repeat,
            CASE WHEN pc.cost IS NOT NULL AND pr.revenue::numeric > 0
                 THEN round(100.0 * (pr.revenue::numeric - pc.cost::numeric * pr.units_sold) / pr.revenue::numeric)::int END AS margin
       FROM product_replenishment pr LEFT JOIN product_cost pc ON pc.product_id = pr.product_id
      ORDER BY pr.revenue::numeric DESC LIMIT $1`,
    [limit],
  );
  return rows as Record<string, string | number>[];
}

export async function brandPerformance() {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT coalesce(nullif(brand,''),'—') AS name, sum(revenue::numeric)::float8 AS value
       FROM product_replenishment GROUP BY brand ORDER BY 2 DESC LIMIT 10`,
    [],
  );
  return (rows as { name: string; value: number }[]).map((r) => ({ name: r.name, value: Number(r.value) }));
}

export async function profitabilityTotals() {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT coalesce(sum(refunded_total::numeric),0)::float8 AS refunds,
            coalesce(sum(total::numeric),0)::float8 AS gross
       FROM woo_orders WHERE status = ANY($1)`,
    [PAID],
  );
  const r = rows[0] as { refunds: number; gross: number };
  return { discounts: 0, refunds: Number(r.refunds), net: Number(r.gross) - Number(r.refunds) };
}

export async function topCustomers(limit: number) {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT coalesce(nullif(trim(coalesce(first_name,'')||' '||coalesce(last_name,'')),''), email, customer_key) AS customer,
            total_spent::float8 AS spend, paid_orders_count::int AS orders
       FROM customer_metrics ORDER BY total_spent::numeric DESC NULLS LAST LIMIT $1`,
    [limit],
  );
  return rows as Record<string, string | number>[];
}

export async function regionBreakdown() {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT coalesce(nullif(country,''),'—') AS name, count(*)::int AS value
       FROM customer_contact GROUP BY country ORDER BY 2 DESC LIMIT 12`,
    [],
  );
  return (rows as { name: string; value: number }[]).map((r) => ({ name: r.name, value: Number(r.value) }));
}

export async function rfmGrid() {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT recency_score::int AS r, frequency_score::int AS f, count(*)::int AS n
       FROM customer_metrics WHERE recency_score IS NOT NULL AND frequency_score IS NOT NULL GROUP BY 1,2`,
    [],
  );
  const data = rows as { r: number; f: number; n: number }[];
  const maxN = Math.max(...data.map((d) => d.n), 1);
  const grid = [5, 4, 3, 2, 1].map((r) => ({
    label: `R${r}`,
    cells: [1, 2, 3, 4, 5].map((f) => {
      const cell = data.find((d) => d.r === r && d.f === f);
      return cell ? cell.n / maxN : null;
    }),
  }));
  return { rows: grid, colLabels: ["F1", "F2", "F3", "F4", "F5"] };
}
```

- [ ] **Step 2: Smoke-test** — same inline `tsx -e` pattern as Task 5 Step 2, calling each export and logging lengths; fix any wrong column names (`recency_score`/`frequency_score`, `repeat_buyers_count`, `median_cycle_days`, `refunded_total`) against `src/db/schema.ts` before moving on.

- [ ] **Step 3: Verify build + guard**

Run: `npx tsc --noEmit && pnpm build`; `torsor guard src/lib/analytics/deepdive.ts`

- [ ] **Step 4: Commit**

```bash
git add src/lib/analytics/deepdive.ts
git commit -m "feat(analytics): Intelligence-Workspace query layer (deepdive.ts)" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 8: Period selector + rebuild Analytics page as Intelligence Workspace

**Files:**
- Create: `src/components/analytics/period-selector.tsx`
- Modify: `src/app/analytics/page.tsx`

**Interfaces:**
- Consumes: `deepdive.ts` (Task 7), `pipelineByStage` (existing `insights.ts`), `CohortHeatmap`/`Histogram`/`FunnelChart`/`LeaderboardTable` (Tasks 2–3), `AreaChart`/`DonutChart`/`StatCard` (existing).
- Produces: `PeriodSelector({ value }: { value: number })` — renders 30/90/365 chips linking to `?days=N`.

- [ ] **Step 1: Implement PeriodSelector**

```tsx
// src/components/analytics/period-selector.tsx
"use client";
import Link from "next/link";
import { cn } from "@/lib/utils";

export function PeriodSelector({ value }: { value: number }) {
  const opts = [30, 90, 365];
  return (
    <div className="flex gap-1">
      {opts.map((d) => (
        <Link key={d} href={`/analytics?days=${d}`} className={cn("rounded-md border px-2.5 py-1 text-xs", value === d ? "border-primary bg-primary/5 font-medium" : "border-border text-muted-foreground hover:bg-muted/50")}>
          {d === 365 ? "1y" : `${d}d`}
        </Link>
      ))}
    </div>
  );
}
```

- [ ] **Step 2: Rebuild `src/app/analytics/page.tsx`** — accept `searchParams: Promise<{ days?: string }>`; clamp `days` to {30,90,365} default 90. Fetch in one `Promise.all`: `retentionCohorts()`, `acquisitionByMonth()`, `cadenceHistogram()`, `aovHistogram()`, `productLeaderboard(10)`, `brandPerformance()`, `profitabilityTotals()`, `topCustomers(10)`, `regionBreakdown()`, `rfmGrid()`, `pipelineByStage()`, `storeCurrency()`. Render in `Card`s:
  - header with `PeriodSelector`;
  - profitability strip (`StatCard` ×3: net, refunds, discounts);
  - `CohortHeatmap` (retention) ;
  - `AreaChart` (acquisition: map to `{x,y}`);
  - two `Histogram`s (cadence, AOV);
  - `LeaderboardTable` products (columns: product, units [bar], revenue [money,right], margin [right %], repeat [right %]);
  - `BarList` brands; `FunnelChart` pipeline (map stage→{label,value:count}); `LeaderboardTable` top customers (customer, spend [money,bar], orders [right]); `BarList` region; `CohortHeatmap` rfmGrid (valueFormatter shows raw share).
  - Currency formatter as in Task 6.

- [ ] **Step 3: Verify** — `npx tsc --noEmit && pnpm build`; load `/analytics` and `/analytics?days=30` with an admin cookie; confirm widgets render, the selector switches, empty states show. `torsor guard src/app/analytics/page.tsx src/components/analytics/period-selector.tsx`.

- [ ] **Step 4: Commit**

```bash
git add src/app/analytics/page.tsx src/components/analytics/period-selector.tsx
git commit -m "feat(analytics): rebuild Dashboard as Intelligence Workspace (cohorts, histograms, leaderboards, funnel)" -m "Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 9: Final verification + cleanup

- [ ] **Step 1:** `pnpm test` (chart-utils + scoring green).
- [ ] **Step 2:** `npx tsc --noEmit && pnpm build` clean.
- [ ] **Step 3:** `torsor guard $(git diff --name-only HEAD~8)` → no drift.
- [ ] **Step 4:** Remove now-unused `src/components/analytics/monthly-bars.tsx` if no longer referenced (`grep -rn monthly-bars src` returns nothing) and commit the deletion.
- [ ] **Step 5:** Render both pages once more against the dev DB; confirm Overview (Pulse) and Dashboard (Deep-dive) share **no** chart and each shows its full widget set.

---

## Self-Review

**Spec coverage:** Store-Pulse widgets 1–8 → Tasks 4/5/6. Intelligence-Workspace widgets 0–11 → Tasks 1/2/3/7/8. New chart toolkit (7 components) → Tasks 2/3/4/6. Two query modules → Tasks 5/7. Period selector → Task 8. Graceful empty states → present in every component (`length === 0` guard). No-new-dependency / no-map → honored (region = BarList). ✅

**Placeholder scan:** No "TBD/TODO". The page-rebuild steps (Task 6 Step 2, Task 8 Step 2) describe assembly with exact components, props, queries and the exact currency formatter rather than re-pasting ~200 lines of JSX — every referenced symbol is defined in this plan or already exists. ✅

**Type consistency:** `binValues`/`cohortMatrix`/`deltaPct`/`heatColor` signatures used identically across Tasks 1–8. Component prop shapes (`{name,value}`, `{x,y}`, cohort `{label,baseCount,cells}`, leaderboard `rows/columns`) match producers and consumers. Column names in SQL (`median_cycle_days`, `repeat_buyers_count`, `recency_score`, `frequency_score`, `refunded_total`, `created_via`, `total_spent`, `paid_orders_count`, `reorder_status`, `lifecycle_stage`, `frequency_band`) are to be confirmed against `src/db/schema.ts` during the smoke-test steps (5.2, 7.2) — this is called out explicitly so a wrong name is caught before the page tasks. ✅
