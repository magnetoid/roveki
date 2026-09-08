import { test } from "node:test";
import assert from "node:assert/strict";
import { describeDataAge } from "./data-age";
import { MAX_RECOMPUTE_GAP_MS } from "@/lib/analytics/recompute-queue";

/**
 * The "as of" line on Analytics, Insights, Store Pulse and the dashboard.
 *
 * Until this shipped, `customer_metrics.computed_at` was read for display
 * NOWHERE in the app. Through seven days of a frozen pipeline those four pages
 * showed week-old spend, RFM, lifecycle and reorder status with nothing to
 * suggest anything was wrong — and the detection mechanism ended up being a
 * customer emailing about an order.
 *
 * Two properties are being tested, and they pull against each other: it has to
 * SAY SO when the figures are old, and it has to STAY QUIET when they aren't. A
 * warning that is always on screen is furniture, and furniture is not a warning.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

test("a fresh rebuild is stated plainly and raises nothing", () => {
  const r = describeDataAge(20 * 60_000);
  assert.equal(r.stale, false);
  assert.match(r.text, /within the hour/);
});

test("THE OUTAGE: a week-old rebuild is stale and says how old in days", () => {
  const r = describeDataAge(7 * DAY);
  assert.equal(r.stale, true);
  assert.match(r.text, /7 days ago/, "days, not 168 hours — nobody converts that under pressure");
});

test("ABSENCE IS THE MOST BROKEN STATE, so it must never read as fresh", () => {
  // derivedDataAgeMs returns Infinity for an empty or never-stamped metrics
  // table. The signal this replaced scored that as perfect health.
  const r = describeDataAge(Number.POSITIVE_INFINITY);
  assert.equal(r.stale, true);
  assert.match(r.text, /never been built/);

  // NaN is the same class of answer and must land the same way.
  assert.equal(describeDataAge(Number.NaN).stale, true);
});

test("the threshold is the shared one, so the page and the alarm can't disagree", () => {
  // A page that says "fine" while the watchdog is paging an admin is worse than
  // either alone: it teaches people the alarm is wrong.
  assert.equal(describeDataAge(MAX_RECOMPUTE_GAP_MS - HOUR).stale, false, "25h — one slow night");
  assert.equal(describeDataAge(MAX_RECOMPUTE_GAP_MS + HOUR).stale, true, "27h — a night was missed");
});

test("hours are singular when there is one of them", () => {
  assert.match(describeDataAge(90 * 60_000).text, /1 hour ago/);
  assert.match(describeDataAge(5 * HOUR).text, /5 hours ago/);
  assert.match(describeDataAge(30 * HOUR).text, /1 day ago/);
});
