// src/lib/analytics/anomaly.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { median, detectLatestAnomaly } from "./anomaly";

test("median handles odd, even and empty", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), 0);
});

test("returns null without enough history", () => {
  assert.equal(detectLatestAnomaly([1, 2, 3]), null);
});

test("flags a clear low outlier", () => {
  // Stable ~100/week, then a collapse to 20.
  const r = detectLatestAnomaly([100, 98, 102, 101, 99, 100, 20]);
  assert.ok(r);
  assert.equal(r!.isAnomaly, true);
  assert.equal(r!.direction, "low");
  assert.ok(r!.deviationPct !== null && r!.deviationPct < 0);
});

test("flags a clear high outlier", () => {
  const r = detectLatestAnomaly([100, 98, 102, 101, 99, 100, 320]);
  assert.ok(r);
  assert.equal(r!.isAnomaly, true);
  assert.equal(r!.direction, "high");
});

test("does not flag normal variation", () => {
  const r = detectLatestAnomaly([100, 98, 102, 101, 99, 100, 103]);
  assert.ok(r);
  assert.equal(r!.isAnomaly, false);
  assert.equal(r!.direction, "normal");
});

test("a single big order does not skew the baseline (robust to outliers in history)", () => {
  // One historical spike (500) shouldn't raise the baseline enough to hide a
  // genuine collapse — mean/stddev would be fooled; median/MAD isn't.
  const r = detectLatestAnomaly([100, 98, 500, 101, 99, 100, 102, 15]);
  assert.ok(r);
  assert.equal(r!.isAnomaly, true);
  assert.equal(r!.direction, "low");
});

test("flags any change when history is perfectly flat", () => {
  const r = detectLatestAnomaly([50, 50, 50, 50, 50, 50, 51]);
  assert.ok(r);
  assert.equal(r!.isAnomaly, true);
  assert.equal(r!.direction, "high");
});

test("respects a custom threshold", () => {
  // This series' latest point scores ~13.6 on the modified-z scale.
  const series = [100, 98, 102, 101, 99, 100, 130];
  assert.equal(detectLatestAnomaly(series, { threshold: 20 })?.isAnomaly, false);
  assert.equal(detectLatestAnomaly(series, { threshold: 5 })?.isAnomaly, true);
});
