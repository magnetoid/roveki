/**
 * The 12-month revenue strip on the Company 360.
 *
 * Why not `ColumnBars` from the Briefing language: that primitive labels EVERY
 * column, which is right for a 5-to-7 bucket period strip and wrong here — at
 * twelve monthly buckets in a half-width panel each column is ~28px, so "Sep 25"
 * truncates to "Sep…" twelve times and the axis becomes noise. This draws the
 * same bars against a two-ended axis instead, and ramps opacity toward the
 * newest bucket so recency reads without a legend.
 *
 * Why not the Tremor/Recharts BarChart it replaces: no axes, no gridlines, no
 * legend, no tooltip — every reason a charting library exists is unused, and it
 * costs a `"use client"` boundary on a route whose only other client code is the
 * quick-note modal. Each bar carries a `title`, so hovering still yields the
 * exact number with zero JavaScript.
 *
 * Server component.
 */
import { cn } from "@/lib/utils";

export interface RevenueBar {
  key: string;
  /** Axis-style month label, e.g. "Sep 25". */
  label: string;
  value: number;
  /** The value already formatted in the store currency, for the hover title. */
  valueLabel: string;
}

export function RevenueStrip({
  bars,
  empty,
  height = 90,
  className,
}: {
  /** Continuous buckets, oldest first — a zero month must arrive as a zero, not
   *  be missing, or the two axis labels below describe the wrong months. */
  bars: RevenueBar[];
  /** Shown instead of the strip when there is nothing to draw. */
  empty: string;
  height?: number;
  className?: string;
}) {
  const max = Math.max(...bars.map((b) => b.value), 0);
  if (bars.length === 0 || max <= 0) {
    return <p className="text-[12.5px] leading-[1.5] text-muted-foreground">{empty}</p>;
  }
  const first = bars[0];
  const last = bars[bars.length - 1];
  return (
    <div className={cn("flex flex-col gap-[5px]", className)}>
      <div
        className="flex items-end gap-[5px]"
        style={{ height }}
        role="img"
        aria-label={bars.map((b) => `${b.label} ${b.valueLabel}`).join(", ")}
      >
        {bars.map((b, i) => (
          <div
            key={b.key}
            title={`${b.label} · ${b.valueLabel}`}
            className="min-w-0 flex-1 rounded-t-[3px]"
            style={{
              // A zero month keeps a 2px stub so the reader can see it is a
              // measured zero rather than a gap in the series.
              height: `${Math.max(2, (b.value / max) * height)}px`,
              background: "var(--chart-1)",
              opacity: bars.length > 1 ? 0.4 + (0.6 * i) / (bars.length - 1) : 1,
            }}
          />
        ))}
      </div>
      <div className="flex justify-between text-[10.5px] text-muted-foreground">
        <span>{first.label}</span>
        <span>{last.label}</span>
      </div>
    </div>
  );
}
