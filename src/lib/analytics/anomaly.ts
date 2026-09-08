// src/lib/analytics/anomaly.ts
//
// Robust anomaly detection for KPI time-series. Uses the median + MAD (median
// absolute deviation) "modified z-score" — a robust alternative to mean/stddev
// that a single very large order can't skew, matching the app's medians-first
// preference everywhere else. Pure functions only (no I/O) so they're unit-tested.

/** Median of a numeric array (returns 0 for empty). */
export function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export interface AnomalyResult {
  /** The point under test (the most recent value in the series). */
  value: number;
  /** Baseline (median of the trailing history, excluding the tested point). */
  median: number;
  /** Modified z-score: 0.6745·(value − median) / MAD. */
  score: number;
  /** "high"/"low" when |score| ≥ threshold, else "normal". */
  direction: "high" | "low" | "normal";
  isAnomaly: boolean;
  /** How far the value sits from baseline, as a signed fraction (for copy). */
  deviationPct: number | null;
}

/**
 * Test the LAST value of `series` against the distribution of the values before
 * it. Returns null when there isn't enough history to judge. `threshold` is the
 * modified-z cutoff (3.5 is the conventional "outlier" line; lower = touchier).
 */
export function detectLatestAnomaly(
  series: number[],
  opts: { threshold?: number; minPoints?: number } = {},
): AnomalyResult | null {
  const threshold = opts.threshold ?? 3.5;
  const minPoints = opts.minPoints ?? 6;
  if (series.length < minPoints) return null;

  const history = series.slice(0, -1);
  const value = series[series.length - 1];
  const med = median(history);
  const mad = median(history.map((v) => Math.abs(v - med)));

  // Scale = 1.4826·MAD makes it a consistent estimator of σ for normal data.
  // When MAD is 0 (many identical values) fall back to the mean absolute
  // deviation so a departure from a flat line is still catchable.
  let scale = 1.4826 * mad;
  if (scale === 0) {
    const mean = history.reduce((a, b) => a + b, 0) / history.length;
    scale = history.reduce((a, b) => a + Math.abs(b - mean), 0) / history.length;
  }

  if (scale === 0) {
    // History is perfectly constant. Only flag if the new value differs at all.
    const differs = value !== med;
    return {
      value,
      median: med,
      score: differs ? Infinity : 0,
      direction: differs ? (value > med ? "high" : "low") : "normal",
      isAnomaly: differs,
      deviationPct: med !== 0 ? (value - med) / med : null,
    };
  }

  const score = (0.6745 * (value - med)) / scale;
  const isAnomaly = Math.abs(score) >= threshold;
  return {
    value,
    median: med,
    score,
    direction: isAnomaly ? (score > 0 ? "high" : "low") : "normal",
    isAnomaly,
    deviationPct: med !== 0 ? (value - med) / med : null,
  };
}
