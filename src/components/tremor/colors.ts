/**
 * The one place chart colors are defined for the whole Tremor-style set.
 *
 * Colors are CSS variables (`--chart-1..8`, declared in globals.css) so every
 * chart adapts to light/dark automatically and stays consistent with the
 * `bg-{hue}-500` utility classes used elsewhere. Components that assign colors
 * by index (donut, line, bar, area, category, funnel) map over `CHART_SERIES`;
 * components with a named-color API (BarList) resolve through `CHART_COLOR_VAR`.
 */

/** Ordered analytics series palette — blue, emerald, violet, amber, rose, cyan,
 * fuchsia, teal. Index into this for the Nth series' color. */
export const CHART_SERIES = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
  "var(--chart-7)",
  "var(--chart-8)",
] as const;

/** The color for the Nth series (wraps around for long series lists). */
export function seriesColor(i: number): string {
  return CHART_SERIES[((i % CHART_SERIES.length) + CHART_SERIES.length) % CHART_SERIES.length];
}

/** Named palette colors. `gray` maps to the muted foreground for de-emphasized
 * series; every hue maps to the same token as its `CHART_SERIES` position. */
export type TremorColor =
  | "blue"
  | "emerald"
  | "violet"
  | "amber"
  | "rose"
  | "cyan"
  | "fuchsia"
  | "teal"
  | "gray";

/** Named color → CSS variable, so named-color APIs land on the exact same
 * tokens as the indexed series (one palette, no drift). */
export const CHART_COLOR_VAR: Record<TremorColor, string> = {
  blue: "var(--chart-1)",
  emerald: "var(--chart-2)",
  violet: "var(--chart-3)",
  amber: "var(--chart-4)",
  rose: "var(--chart-5)",
  cyan: "var(--chart-6)",
  fuchsia: "var(--chart-7)",
  teal: "var(--chart-8)",
  gray: "var(--muted-foreground)",
};

/** The ordered named palette — mirrors `CHART_SERIES` for callers that prefer
 * to pass names (e.g. `<LineChart colors={TREMOR_COLORS} />`). */
export const TREMOR_COLORS: TremorColor[] = [
  "blue",
  "emerald",
  "violet",
  "amber",
  "rose",
  "cyan",
  "fuchsia",
  "teal",
];

/** Resolve a `TremorColor` name to its CSS variable. */
export function colorVar(c: TremorColor): string {
  return CHART_COLOR_VAR[c];
}
