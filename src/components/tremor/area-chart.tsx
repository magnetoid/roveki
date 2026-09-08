"use client";

import { useId } from "react";
import {
  AreaChart as ReArea,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import { formatNumber } from "@/lib/format";

export interface AreaPoint {
  x: string;
  y?: number;
  /** Optional aligned comparison value (rendered only when `compareLabel` is set). */
  y2?: number;
}

function AreaTooltip({
  active,
  payload,
  label,
  valueFormatter,
}: {
  active?: boolean;
  payload?: Array<{ value?: number; name?: string; dataKey?: string }>;
  label?: string;
  valueFormatter: (n: number) => string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border bg-popover px-2.5 py-1.5 text-xs shadow-md">
      <div className="font-medium">{label}</div>
      {payload.map((p) => (
        <div key={String(p.dataKey)} className="text-muted-foreground">
          {payload.length > 1 && p.name ? `${p.name}: ` : ""}
          {valueFormatter(p.value ?? 0)}
        </div>
      ))}
    </div>
  );
}

/** Filled area trend chart for a single time series. Pass `compareLabel` (and
 * `y2` on each point) to overlay an index-aligned comparison series as a muted
 * dashed line. */
export function AreaChart({
  data,
  valueFormatter = formatNumber,
  height = 220,
  color = "var(--chart-1)",
  compareLabel,
  compareColor = "var(--muted-foreground)",
}: {
  data: AreaPoint[];
  valueFormatter?: (n: number) => string;
  height?: number;
  color?: string;
  compareLabel?: string;
  compareColor?: string;
}) {
  // Unique gradient id per instance so two area charts on one page don't share
  // (and cross-tint) the same <linearGradient>. useId is stable across SSR/CSR.
  const gid = `area-${useId().replace(/:/g, "")}`;
  if (data.length === 0) return <p className="text-sm text-muted-foreground">No data in range.</p>;

  return (
    <div>
      <ResponsiveContainer width="100%" height={height}>
        <ReArea data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={color} stopOpacity={0.3} />
              <stop offset="95%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-border/60" />
          <XAxis dataKey="x" tickLine={false} axisLine={false} fontSize={11} tick={{ fill: "currentColor" }} className="text-muted-foreground" />
          <YAxis tickFormatter={valueFormatter} tickLine={false} axisLine={false} width={52} fontSize={11} tick={{ fill: "currentColor" }} className="text-muted-foreground" />
          <Tooltip content={<AreaTooltip valueFormatter={valueFormatter} />} />
          <Area type="linear" dataKey="y" name="Current period" stroke={color} strokeWidth={2} fill={`url(#${gid})`} />
          {compareLabel ? (
            <Area
              type="linear"
              dataKey="y2"
              name={compareLabel}
              stroke={compareColor}
              strokeWidth={1.5}
              strokeDasharray="4 4"
              fill="transparent"
              connectNulls
            />
          ) : null}
        </ReArea>
      </ResponsiveContainer>
      {compareLabel ? (
        <div className="mt-1 flex items-center gap-4 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-0.5 w-4 rounded-full" style={{ background: color }} />
            Current period
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden
              className="h-0 w-4 border-t-2 border-dashed"
              style={{ borderColor: compareColor }}
            />
            {compareLabel}
          </span>
        </div>
      ) : null}
    </div>
  );
}
