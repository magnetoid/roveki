"use client";

import {
  BarChart as ReBar,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend as ReLegend,
} from "recharts";
import { formatCurrency, formatNumber } from "@/lib/format";
import { seriesColor } from "./colors";

interface BarSeries {
  key: string;
  name?: string;
  color?: string;
}

function BarTooltip({
  active,
  payload,
  label,
  valueFormatter,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number; color?: string }>;
  label?: string;
  valueFormatter: (n: number) => string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border bg-popover px-2.5 py-1.5 text-xs shadow-md">
      <div className="mb-0.5 font-medium">{label}</div>
      {payload.map((p, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <span className="size-2 shrink-0 rounded-full" style={{ background: p.color }} />
          <span className="text-muted-foreground">{p.name}</span>
          <span className="ml-3 tabular-nums">{valueFormatter(p.value ?? 0)}</span>
        </div>
      ))}
    </div>
  );
}

/** Vertical bar chart — single series, or grouped/stacked when given many. */
export function BarChart({
  data,
  index,
  series,
  valueFormatter,
  currency,
  height = 240,
  stacked = false,
  showLegend = true,
}: {
  data: Record<string, string | number>[];
  index: string;
  series: BarSeries[];
  valueFormatter?: (n: number) => string;
  /** Server pages can't pass functions across the RSC boundary — pass `currency`
   * instead to format values as money (mirrors ComboChart). */
  currency?: string;
  height?: number;
  stacked?: boolean;
  showLegend?: boolean;
}) {
  const fmt = valueFormatter ?? (currency ? (n: number) => formatCurrency(n, currency, 0) : formatNumber);
  if (data.length === 0) return <p className="text-sm text-muted-foreground">No data.</p>;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ReBar data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-border/60" />
        <XAxis dataKey={index} tickLine={false} axisLine={false} fontSize={11} tick={{ fill: "currentColor" }} className="text-muted-foreground" />
        <YAxis tickFormatter={fmt} tickLine={false} axisLine={false} width={52} fontSize={11} tick={{ fill: "currentColor" }} className="text-muted-foreground" />
        <Tooltip cursor={{ fill: "var(--muted)", opacity: 0.4 }} content={<BarTooltip valueFormatter={fmt} />} />
        {showLegend && series.length > 1 ? <ReLegend wrapperStyle={{ fontSize: 12 }} /> : null}
        {series.map((s, i) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            name={s.name ?? s.key}
            fill={s.color ?? seriesColor(i)}
            stackId={stacked ? "stack" : undefined}
            radius={stacked ? 0 : [3, 3, 0, 0]}
          />
        ))}
      </ReBar>
    </ResponsiveContainer>
  );
}
