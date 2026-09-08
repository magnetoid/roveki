// src/lib/analytics/chart-utils.ts
export function deltaPct(current: number, prior: number): number | null {
  if (!prior) return null;
  return Math.round(((current - prior) / prior) * 100);
}

export function binValues(values: number[], binCount: number): { label: string; count: number }[] {
  if (values.length === 0 || binCount < 1) return [];
  // Fold rather than spread — Math.min(...values)/Math.max(...values) throws
  // RangeError (call-stack overflow) once `values` exceeds ~100k elements, and
  // the all-time cadence/AOV histograms run unbounded (no LIMIT) queries.
  let min = values[0];
  let max = values[0];
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (min === max) return [{ label: `${Math.round(min)}`, count: values.length }];
  const width = (max - min) / binCount;
  const bins = Array.from({ length: binCount }, (_, i) => ({
    label: `${Math.round(min + i * width)}–${Math.round(min + (i + 1) * width)}`,
    count: 0,
  }));
  for (const v of values) {
    const idx = Math.min(binCount - 1, Math.floor((v - min) / width));
    bins[idx].count++;
  }
  return bins;
}

export function heatColor(ratio: number): string {
  const r = Math.max(0, Math.min(1, ratio));
  // light slate (245,247,250) → primary blue (37,99,235)
  const mix = (a: number, b: number) => Math.round(a + (b - a) * r);
  return `rgb(${mix(245, 37)}, ${mix(247, 99)}, ${mix(250, 235)})`;
}

export interface CohortRow {
  cohort: string;
  baseCount: number;
  cells: (number | null)[];
}

export function cohortMatrix(
  rows: { cohort: string; period: number; value: number }[],
  base: Record<string, number>,
): CohortRow[] {
  const cohorts = [...new Set(rows.map((r) => r.cohort))].sort();
  const maxPeriod = rows.reduce((m, r) => Math.max(m, r.period), 0);
  return cohorts.map((cohort) => {
    const baseCount = base[cohort] ?? 0;
    const cells: (number | null)[] = Array.from({ length: maxPeriod + 1 }, () => null);
    for (const r of rows.filter((x) => x.cohort === cohort)) {
      cells[r.period] = baseCount ? r.value / baseCount : null;
    }
    return { cohort, baseCount, cells };
  });
}
