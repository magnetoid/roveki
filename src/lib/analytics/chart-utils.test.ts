// src/lib/analytics/chart-utils.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { deltaPct, binValues, heatColor, cohortMatrix } from "./chart-utils";

test("deltaPct computes percentage change", () => {
  assert.equal(deltaPct(120, 100), 20);
  assert.equal(deltaPct(80, 100), -20);
});

test("deltaPct returns null when prior is zero", () => {
  assert.equal(deltaPct(50, 0), null);
});

test("binValues buckets into equal-width bins", () => {
  const bins = binValues([1, 2, 3, 10], 3);
  assert.equal(bins.length, 3);
  assert.equal(bins.reduce((s, b) => s + b.count, 0), 4);
});

test("binValues returns [] for empty input", () => {
  assert.deepEqual(binValues([], 5), []);
});

test("heatColor returns an rgb string within range", () => {
  assert.match(heatColor(0), /^rgb\(/);
  assert.match(heatColor(1), /^rgb\(/);
});

test("cohortMatrix pivots long rows into ratios", () => {
  const m = cohortMatrix(
    [
      { cohort: "2026-01", period: 0, value: 10 },
      { cohort: "2026-01", period: 1, value: 5 },
    ],
    { "2026-01": 10 },
  );
  assert.equal(m[0].cohort, "2026-01");
  assert.equal(m[0].baseCount, 10);
  assert.equal(m[0].cells[0], 1);
  assert.equal(m[0].cells[1], 0.5);
});
