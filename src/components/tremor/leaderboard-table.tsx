// src/components/tremor/leaderboard-table.tsx
import { MicroBar } from "@/components/briefing/bars";
import { cn } from "@/lib/utils";

export interface LeaderboardColumn {
  key: string;
  label: string;
  /**
   * `true` fills the cell's background proportionally behind the value.
   * `"track"` puts a thin proportional bar BESIDE the value, which is what a
   * units column wants — the bar carries the comparison, the figure carries the
   * amount, and neither has to be read out of the other.
   */
  bar?: boolean | "track";
  format?: (v: number) => string;
  align?: "left" | "right";
  /**
   * Row key for a muted second line under this cell's value — a product's brand
   * under its name. A leaderboard of names with no attribution makes two
   * suppliers' lines indistinguishable.
   */
  sub?: string;
  /** Column width, e.g. "130px". The first column takes the remainder. */
  width?: string;
}

export function LeaderboardTable({
  rows,
  columns,
  rank = true,
  empty = "No data.",
}: {
  rows: Record<string, string | number | null>[];
  columns: LeaderboardColumn[];
  /** The "#" gutter. Off where the order is already obvious from the bars. */
  rank?: boolean;
  empty?: React.ReactNode;
}) {
  if (rows.length === 0) return <p className="text-[12.5px] text-muted-foreground">{empty}</p>;
  const maxByKey: Record<string, number> = {};
  for (const c of columns) {
    if (c.bar) maxByKey[c.key] = Math.max(...rows.map((r) => Number(r[c.key]) || 0), 1);
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="bg-muted/40">
            {rank ? <th className="w-8 py-[7px] pl-3 pr-2 text-left text-[10.5px] font-black uppercase tracking-[0.07em] text-muted-foreground">#</th> : null}
            {columns.map((c, i) => (
              <th
                key={c.key}
                style={c.width ? { width: c.width } : undefined}
                className={cn(
                  "py-[7px] text-[10.5px] font-black uppercase tracking-[0.07em] text-muted-foreground",
                  i === 0 && !rank ? "pl-3 pr-2" : "px-2",
                  i === columns.length - 1 && "pr-3",
                  c.align === "right" ? "text-right" : "text-left",
                )}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t">
              {rank ? (
                <td className="py-[9px] pl-3 pr-2 text-[11.5px] tabular-nums text-muted-foreground">{i + 1}</td>
              ) : null}
              {columns.map((c, ci) => {
                const raw = r[c.key];
                const num = Number(raw) || 0;
                const text = c.format && raw != null ? c.format(num) : raw == null || raw === "" ? "—" : String(raw);
                const sub = c.sub ? r[c.sub] : null;
                const cls = cn(
                  "py-[9px] align-middle",
                  ci === 0 && !rank ? "pl-3 pr-2" : "px-2",
                  ci === columns.length - 1 && "pr-3",
                  c.align === "right" ? "text-right tabular-nums" : "",
                  ci === 0 ? "font-bold text-foreground" : "text-label",
                );
                return (
                  <td key={c.key} className={cls}>
                    {c.bar === "track" ? (
                      <div className="flex items-center gap-2">
                        <MicroBar
                          className="h-[6px] min-w-[28px] flex-1"
                          pct={(num / (maxByKey[c.key] || 1)) * 100}
                          title={`${text} of ${c.label.toLowerCase()}, against the top row`}
                        />
                        <span className="shrink-0 tabular-nums">{text}</span>
                      </div>
                    ) : c.bar ? (
                      <div className="relative">
                        <div
                          className="absolute inset-y-0 left-0 rounded"
                          style={{
                            width: `${(num / (maxByKey[c.key] || 1)) * 100}%`,
                            background: "color-mix(in oklch, var(--chart-1) 12%, transparent)",
                          }}
                        />
                        <span className="relative">{text}</span>
                      </div>
                    ) : (
                      <>
                        <span>{text}</span>
                        {sub ? <div className="mt-[1px] text-[11.5px] font-normal text-muted-foreground">{sub}</div> : null}
                      </>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
