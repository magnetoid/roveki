// src/components/tremor/cohort-heatmap.tsx
import { heatColor } from "@/lib/analytics/chart-utils";
import { TONE_VAR, type Tone } from "@/components/briefing/tone";

export interface HeatRow {
  label: string;
  /** Shown in brackets after the label — a cohort's size. */
  baseCount?: number;
  /** The value each cell DISPLAYS (a retention ratio, or a raw count). */
  cells: (number | null)[];
  /**
   * 0–1 fill strength per cell, when it is not the displayed value itself. A
   * retention grid shows ratios and tints by them; a count grid shows people and
   * tints by their share of the busiest cell, so the two have to be separable.
   */
  intensity?: (number | null)[];
  /**
   * Per-cell tone override. Absent cells use the blue heat ramp. Used where a
   * cell means something beyond "bigger" — a frequent buyer who has gone quiet
   * is not a darker blue, it is a loss.
   */
  tones?: (Tone | null | undefined)[];
}

/**
 * A grid of tinted cells with a row gutter and a column header.
 *
 * Two callers with genuinely different needs: retention cohorts (ratios, blue
 * ramp, empty cells for months that have not happened yet) and the RFM band grid
 * (headcounts, tone-coded cells). Both are the same object — a labelled matrix
 * whose fill carries magnitude — so they share this rather than each hand-rolling
 * a `grid-template-columns` and drifting.
 */
export function CohortHeatmap({
  rows,
  colLabels,
  valueFormatter = (r) => `${Math.round(r * 100)}%`,
  emptyCell = "",
  empty = "No data.",
}: {
  rows: HeatRow[];
  colLabels: string[];
  valueFormatter?: (value: number) => string;
  /** Rendered in a cell with no value — an em dash reads better than a blank. */
  emptyCell?: string;
  /** Rendered instead of the grid when there are no rows at all. */
  empty?: React.ReactNode;
}) {
  if (rows.length === 0) return <p className="text-[12.5px] text-muted-foreground">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-[3px] text-[11px]">
        <thead>
          <tr>
            <th className="w-[62px] text-left font-medium text-muted-foreground"> </th>
            {colLabels.map((c) => (
              <th key={c} className="px-1 text-center font-medium text-muted-foreground">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <td className="whitespace-nowrap pr-2 text-[11.5px] text-label">
                {row.label}
                {row.baseCount != null ? <span className="ml-1 text-[10px] text-muted-foreground">({row.baseCount})</span> : null}
              </td>
              {row.cells.map((cell, i) => {
                const strength = row.intensity?.[i] ?? cell;
                const tone = row.tones?.[i] ?? null;
                const fill =
                  cell == null || strength == null
                    ? undefined
                    : tone
                      ? {
                          // Tone tints stay on the CSS custom properties, so the
                          // grid follows the theme instead of baking a light-mode rgb.
                          background: `color-mix(in oklch, ${TONE_VAR[tone]} ${Math.round(
                            14 + Math.max(0, Math.min(1, strength)) * 58,
                          )}%, transparent)`,
                        }
                      : { background: heatColor(strength), color: strength > 0.55 ? "white" : "inherit" };
                return (
                  <td
                    key={i}
                    className="h-[26px] rounded-[3px] text-center font-bold tabular-nums"
                    style={fill}
                  >
                    {cell == null ? <span className="font-normal text-muted-foreground">{emptyCell}</span> : valueFormatter(cell)}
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
