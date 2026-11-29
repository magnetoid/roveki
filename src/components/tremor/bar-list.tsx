import { cn } from "@/lib/utils";
import { formatNumber } from "@/lib/format";
import { colorVar, type TremorColor } from "./colors";

export interface BarListItem {
  name: string;
  value: number;
  href?: string;
  sub?: string;
}

/** Tremor-style horizontal bar list: label sits on a proportional bar, value to the right. */
export function BarList({
  data,
  valueFormatter = formatNumber,
  color = "blue",
  className,
}: {
  data: BarListItem[];
  valueFormatter?: (n: number) => string;
  color?: TremorColor;
  className?: string;
}) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <div className={cn("space-y-2", className)}>
      {data.length === 0 ? (
        <p className="text-sm text-muted-foreground">No data.</p>
      ) : (
        data.map((item, i) => (
          <div key={`${item.name}-${i}`} className="flex items-center justify-between gap-4">
            <div className="relative h-8 flex-1 overflow-hidden rounded">
              <div
                className="absolute inset-y-0 left-0 rounded"
                style={{
                  width: `${Math.max((item.value / max) * 100, 2)}%`,
                  background: `color-mix(in oklch, ${colorVar(color)} 22%, transparent)`,
                }}
              />
              <div className="absolute inset-0 flex items-center gap-2 px-2">
                {item.href ? (
                  <a href={item.href} className="truncate text-sm font-medium hover:underline">
                    {item.name}
                  </a>
                ) : (
                  <span className="truncate text-sm font-medium">{item.name}</span>
                )}
                {item.sub ? (
                  <span className="shrink-0 text-xs text-muted-foreground">{item.sub}</span>
                ) : null}
              </div>
            </div>
            <span className="w-24 shrink-0 text-right text-sm tabular-nums text-muted-foreground">
              {valueFormatter(item.value)}
            </span>
          </div>
        ))
      )}
    </div>
  );
}
