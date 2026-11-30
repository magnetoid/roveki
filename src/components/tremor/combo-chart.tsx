"use client";

import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend as ReLegend,
} from "recharts";
import { formatCurrency, formatNumber } from "@/lib/format";
import { seriesColor } from "./colors";

interface Field {
  key: string;
  name?: string;
  color?: string;
}

function ComboTooltip({
  active,
  payload,
  label,
  valueFormatter,
  lineFormatter,
  lineKeys,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number; color?: string; dataKey?: string | number }>;
  label?: string;
  valueFormatter: (n: number) => string;
  lineFormatter: (n: number) => string;
  lineKeys: string[];
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border bg-popover px-2.5 py-1.5 text-xs shadow-md">
      <div className="mb-0.5 font-medium">{label}</div>
      {payload.map((p, i) => {
        const fmt = lineKeys.includes(String(p.dataKey)) ? lineFormatter : valueFormatter;
        return (
          <div key={i} className="flex items-center gap-1.5">
            <span className="size-2 shrink-0 rounded-full" style={{ background: p.color }} />
            <span className="text-muted-foreground">{p.name}</span>
            <span className="ml-3 tabular-nums">{fmt(p.value ?? 0)}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Two independent y-axes: the `bars` series on the left, one or more `lines` on
 * the right — e.g. revenue (left, money) with orders (right, count). Set
 * `barsAsLines` to draw the left-axis series as lines too, for an all-lines,
 * dual-scale chart instead of bars + line. */
export function ComboChart({
  data,
  index,
  bars,
  lines,
  valueFormatter,
  lineValueFormatter,
  currency,
  barsAsLines = false,
  height = 260,
}: {
  data: Record<string, string | number>[];
  index: string;
  bars: Field[];
  lines: Field[];
  /** Client-side callers only — a server page must NOT pass functions across the
   * RSC boundary (they don't serialize). Server pages pass `currency` instead. */
  valueFormatter?: (n: number) => string;
  lineValueFormatter?: (n: number) => string;
  /** Serializable alternative for server pages: format the bar axis as money in
   * this currency (lines stay plain numbers). */
  currency?: string;
  /** Render the left-axis (`bars`) series as lines rather than bars. */
  barsAsLines?: boolean;
  height?: number;
}) {
  if (data.length === 0) return <p className="text-sm text-muted-foreground">No data.</p>;
  const fmtBars =
    valueFormatter ?? (currency ? (n: number) => formatCurrency(n, currency, 0) : formatNumber);
  const fmtLine = lineValueFormatter ?? (currency ? formatNumber : fmtBars);
  const lineKeys = lines.map((l) => l.key);
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-border/60" />
        <XAxis dataKey={index} tickLine={false} axisLine={false} fontSize={11} tick={{ fill: "currentColor" }} className="text-muted-foreground" />
        <YAxis yAxisId="left" tickFormatter={fmtBars} tickLine={false} axisLine={false} width={52} fontSize={11} tick={{ fill: "currentColor" }} className="text-muted-foreground" />
        <YAxis yAxisId="right" orientation="right" tickFormatter={fmtLine} tickLine={false} axisLine={false} width={48} fontSize={11} tick={{ fill: "currentColor" }} className="text-muted-foreground" />
        <Tooltip cursor={{ fill: "var(--muted)", opacity: 0.4 }} content={<ComboTooltip valueFormatter={fmtBars} lineFormatter={fmtLine} lineKeys={lineKeys} />} />
        <ReLegend wrapperStyle={{ fontSize: 12 }} />
        {bars.map((b, i) =>
          barsAsLines ? (
            <Line
              key={b.key}
              yAxisId="left"
              type="linear"
              dataKey={b.key}
              name={b.name ?? b.key}
              stroke={b.color ?? seriesColor(i)}
              strokeWidth={2}
              dot={false}
            />
          ) : (
            <Bar key={b.key} yAxisId="left" dataKey={b.key} name={b.name ?? b.key} fill={b.color ?? seriesColor(i)} radius={[3, 3, 0, 0]} />
          ),
        )}
        {lines.map((l, i) => (
          <Line
            key={l.key}
            yAxisId="right"
            type="linear"
            dataKey={l.key}
            name={l.name ?? l.key}
            stroke={l.color ?? seriesColor(bars.length + i)}
            strokeWidth={2}
            dot={false}
          />
        ))}
      </ComposedChart>
    </ResponsiveContainer>
  );
}
