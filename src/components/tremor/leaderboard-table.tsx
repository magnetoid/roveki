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
              const text = c.format && raw != null ? c.format(num) : String(raw ?? "—");
              return (
                <td key={c.key} className={cn("py-1.5 px-2", c.align === "right" ? "text-right tabular-nums" : "")}>
                  {c.bar ? (
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 rounded" style={{ width: `${(num / (maxByKey[c.key] || 1)) * 100}%`, background: "color-mix(in oklch, var(--chart-1) 12%, transparent)" }} />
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
