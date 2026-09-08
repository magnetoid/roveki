// src/components/tremor/funnel-chart.tsx
import { formatNumber } from "@/lib/format";

export function FunnelChart({
  data,
  valueFormatter = formatNumber,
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
              <div className="flex h-full items-center rounded px-2 text-xs font-medium text-white" style={{ width: `${pct}%`, background: "var(--chart-1)" }}>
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
