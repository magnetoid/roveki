import { cn } from "@/lib/utils";
import { formatNumber } from "@/lib/format";
import { seriesColor } from "./colors";

/** Tremor-style segmented proportion bar with an optional legend. */
export function CategoryBar({
  values,
  labels,
  valueFormatter = formatNumber,
  className,
}: {
  values: number[];
  labels?: string[];
  valueFormatter?: (n: number) => string;
  className?: string;
}) {
  const total = values.reduce((a, b) => a + b, 0) || 1;
  return (
    <div className={cn("space-y-2.5", className)}>
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
        {values.map((v, i) => (
          <div key={i} style={{ width: `${(v / total) * 100}%`, background: seriesColor(i) }} />
        ))}
      </div>
      {labels ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {labels.map((l, i) => (
            <div key={i} className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="size-2 rounded-full" style={{ background: seriesColor(i) }} />
              <span className="max-w-[12rem] truncate text-foreground">{l}</span>
              <span className="tabular-nums">{valueFormatter(values[i])}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
