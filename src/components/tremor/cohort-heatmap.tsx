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
