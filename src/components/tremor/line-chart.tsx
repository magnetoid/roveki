// src/components/tremor/line-chart.tsx
"use client";
import { LineChart as ReLine, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import { formatNumber } from "@/lib/format";
import { seriesColor } from "./colors";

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
  valueFormatter = formatNumber,
  height = 240,
}: {
  data: Record<string, string | number>[];
  series: { key: string; name: string; color?: string }[];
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
        {series.map((s, i) => (
          <Line key={s.key} type="linear" dataKey={s.key} name={s.name} stroke={s.color ?? seriesColor(i)} strokeWidth={2} dot={false} />
        ))}
      </ReLine>
    </ResponsiveContainer>
  );
}
