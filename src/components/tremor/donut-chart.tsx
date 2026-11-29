"use client";

import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts";
import { formatNumber } from "@/lib/format";
import { seriesColor } from "./colors";

export interface DonutDatum {
  name: string;
  value: number;
}

function DonutTooltip({
  active,
  payload,
  valueFormatter,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number }>;
  valueFormatter: (n: number) => string;
}) {
  if (!active || !payload?.length) return null;
  const p = payload[0];
  return (
    <div className="rounded-md border bg-popover px-2.5 py-1.5 text-xs shadow-md">
      <span className="font-medium">{p.name}</span>{" "}
      <span className="text-muted-foreground">{valueFormatter(p.value ?? 0)}</span>
    </div>
  );
}

/** Donut with a center total and a value legend — for categorical breakdowns. */
export function DonutChart({
  data,
  valueFormatter = formatNumber,
  centerLabel = "total",
}: {
  data: DonutDatum[];
  valueFormatter?: (n: number) => string;
  centerLabel?: string;
}) {
  const total = data.reduce((s, d) => s + d.value, 0);
  if (total === 0) return <p className="text-sm text-muted-foreground">No data.</p>;

  return (
    <div className="flex flex-wrap items-center gap-4 sm:flex-nowrap">
      <div className="relative h-36 w-36 shrink-0">
        {/* initialDimension matches the fixed h-36 w-36 wrapper (SSR warning fix). */}
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 144, height: 144 }}>
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              innerRadius="64%"
              outerRadius="100%"
              paddingAngle={1}
              stroke="none"
            >
              {data.map((_, i) => (
                <Cell key={i} fill={seriesColor(i)} />
              ))}
            </Pie>
            <Tooltip content={<DonutTooltip valueFormatter={valueFormatter} />} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-19 leading-none font-semibold tracking-[-0.02em] tabular-nums">{valueFormatter(total)}</span>
          <span className="text-xs text-muted-foreground">{centerLabel}</span>
        </div>
      </div>
      <ul className="min-w-0 flex-1 space-y-1">
        {data.map((d, i) => (
          <li key={d.name} className="flex items-center justify-between gap-2 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: seriesColor(i) }} />
              <span className="truncate">{d.name}</span>
            </span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{valueFormatter(d.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
