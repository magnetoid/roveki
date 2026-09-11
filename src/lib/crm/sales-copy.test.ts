import test from "node:test";
import assert from "node:assert/strict";
import {
  NO_REASON_RECORDED,
  SILTING_STREAK_MONTHS,
  completedMonths,
  expectedCloseClause,
  lossClause,
  mergeLossReasons,
  monthLabels,
  salesNarrative,
  siltingStreak,
  topLossReasons,
  unownedClause,
  winRateClause,
  type SalesCopyInput,
} from "./sales-copy";

/** Apr–Aug are finished; Sep is the current, partial month. Created beats
 *  closed in Jun/Jul/Aug — a three-month streak — and Sep closed far more than
 *  it opened, which is exactly the bucket a naive streak would trip over. */
const monthly = [
  { month: "2026-04", created: 5, closed: 9 },
  { month: "2026-05", created: 6, closed: 8 },
  { month: "2026-06", created: 12, closed: 10 },
  { month: "2026-07", created: 14, closed: 8 },
  { month: "2026-08", created: 9, closed: 3 },
  { month: "2026-09", created: 2, closed: 9 },
];

const base: SalesCopyInput = {
  totalDeals: 93,
  openCount: 11,
  wonCount: 31,
  lostCount: 51,
  winRate: 31 / 82,
  monthly,
  currentMonth: "2026-09",
  recent: { won: 8, lost: 13 },
  prior: { won: 7, lost: 12 },
  topLossReason: { reason: "No response", count: 19 },
  overdueExpectedClose: 4,
  missingExpectedClose: 5,
};

/* ------------------------------------------------------------------ months --- */

test("month labels stay bare inside one year and carry the year across a boundary", () => {
  assert.deepEqual(monthLabels(["2026-04", "2026-05", "2026-06"]), ["Apr", "May", "Jun"]);
  assert.deepEqual(monthLabels(["2025-11", "2025-12", "2026-01"]), ["Nov ’25", "Dec ’25", "Jan ’26"]);
  // Junk in, junk out — but legible junk, never a crash or an "undefined".
  assert.deepEqual(monthLabels(["2026-99"]), ["2026-99"]);
});

test("the current, partial month is never treated as a completed one", () => {
  assert.deepEqual(
    completedMonths(monthly, "2026-09").map((m) => m.month),
    ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08"],
  );
});

test("the silting streak counts finished months only", () => {
  // Jun, Jul, Aug all opened more than they closed; May did not, so it stops there.
  assert.equal(siltingStreak(monthly, "2026-09"), 3);
  // The very bug this guards: counting September (2 created, 9 closed) as a
  // month would still give 0, but counting a partial month where nothing has
  // closed YET is how "3 months running" fires on the 2nd of the month.
  const partial = [...monthly.slice(0, 5), { month: "2026-09", created: 1, closed: 0 }];
  assert.equal(siltingStreak(partial, "2026-09"), 3, "the unfinished month must not extend the streak");
  assert.equal(siltingStreak(partial, "2026-10"), 4, "once it is finished, it counts");
});

test("a pipeline that clears as fast as it fills has no streak", () => {
  const even = monthly.map((m) => ({ ...m, created: 5, closed: 5 }));
  assert.equal(siltingStreak(even, "2026-09"), 0);
});

/* --------------------------------------------------------------- win rate --- */

test("a win rate with two comparable windows names the direction, not a bare delta", () => {
  // 38% recent (8 of 21) vs 37% prior (7 of 19) — inside the flat band.
  assert.match(winRateClause(base), /^Win rate holds at 38% all time — 38% over the last 90 days against 37%/);

  const up = winRateClause({ ...base, recent: { won: 15, lost: 5 }, prior: { won: 5, lost: 15 } });
  assert.match(up, /improving — 75% over the last 90 days against 25%/);

  const down = winRateClause({ ...base, recent: { won: 5, lost: 15 }, prior: { won: 15, lost: 5 } });
  assert.match(down, /slipping — 25% over the last 90 days against 75%/);
});

test("a missing window degrades to plain language rather than a fabricated trend", () => {
  const noPrior = winRateClause({ ...base, prior: { won: 0, lost: 0 } });
  assert.match(noPrior, /no earlier 90-day window to compare it against/);
  assert.doesNotMatch(noPrior, /improving|slipping|holds/);

  const noRecent = winRateClause({ ...base, recent: { won: 0, lost: 0 } });
  assert.match(noRecent, /nothing has closed in the last 90 days/);

  const nothing = winRateClause({ ...base, winRate: null, wonCount: 0, lostCount: 0 });
  assert.equal(nothing, "Nothing has closed yet, so there is no win rate to judge the pipeline by.");
});

/* ----------------------------------------------------------- loss reasons --- */

test("loss reasons merge across casing and keep the most-used spelling", () => {
  const merged = mergeLossReasons([
    { reason: "No response", count: 12 },
    { reason: "no response", count: 7 },
    { reason: "Price", count: 13 },
    { reason: "  PRICE  ", count: 2 },
  ]);
  assert.deepEqual(merged, [
    { reason: "No response", count: 19 },
    { reason: "Price", count: 15 },
  ]);
});

test("the free-text tail folds into one Other row rather than fifty bars", () => {
  const rows = [
    { reason: "No response", count: 19 },
    { reason: "Price", count: 13 },
    { reason: "Chose competitor", count: 11 },
    { reason: "Timing", count: 5 },
    { reason: "Went quiet after the sample", count: 2 },
    { reason: "Budget froze", count: 1 },
  ];
  const bars = topLossReasons(rows, 51);
  assert.equal(bars.length, 5);
  assert.deepEqual(bars[0], { reason: "No response", count: 19, share: 37 });
  assert.deepEqual(bars[4], { reason: "Other (2 reasons)", count: 3, share: 6, foldedReasons: 2 });
  // Nothing to fold means no Other row at all.
  assert.equal(topLossReasons(rows.slice(0, 3), 43).length, 3);
  // No lost deals at all: shares are 0, never NaN.
  assert.deepEqual(topLossReasons([{ reason: "Price", count: 0 }], 0), [{ reason: "Price", count: 0, share: 0 }]);
});

test("an unrecorded top reason is reported as a data-quality problem, not a reason", () => {
  const n = salesNarrative({ ...base, topLossReason: { reason: NO_REASON_RECORDED, count: 40 } });
  assert.match(n.lossCaption, /Most lost deals have no reason recorded/);
  assert.match(n.support, /have no reason recorded against them/);
  assert.doesNotMatch(n.support, /most common reason deals are lost/);
});

test("no lost deals produces no loss clause and an honest empty caption", () => {
  const i = { ...base, lostCount: 0, topLossReason: null, winRate: 1 };
  assert.equal(lossClause(i), null);
  assert.equal(salesNarrative(i).lossCaption, "No lost deals yet.");
});

/* --------------------------------------------------------- expected close --- */

test("the expected-close clause distinguishes overdue from simply undated", () => {
  assert.match(expectedCloseClause(base), /^4 open deals already past their expected close date$/);
  assert.match(
    expectedCloseClause({ ...base, overdueExpectedClose: 1, missingExpectedClose: 0 }),
    /^1 open deal already past its expected close date$/,
  );
  assert.match(
    expectedCloseClause({ ...base, overdueExpectedClose: 0, missingExpectedClose: 9 }),
    /^9 of 11 open deals have no expected close date, so nothing here is overdue on paper$/,
  );
  assert.match(
    expectedCloseClause({ ...base, overdueExpectedClose: 0, missingExpectedClose: 11 }),
    /^no open deal has an expected close date/,
  );
  assert.equal(
    expectedCloseClause({ ...base, overdueExpectedClose: 0, missingExpectedClose: 0 }),
    "every open deal is still inside its expected close date",
  );
  assert.equal(expectedCloseClause({ ...base, openCount: 0 }), "no deals are open");
});

/* -------------------------------------------------------------- narrative --- */

test("a silting pipeline opens with the verdict and backs it with the streak", () => {
  const n = salesNarrative(base);
  assert.equal(n.silting, true);
  assert.equal(n.siltingStreak, 3);
  assert.equal(n.lead, "Deals are being created faster than they close — 3 months running.");
  assert.equal(n.flowCaption, "Created has outpaced closed for 3 months — 4 open deals already past their expected close date.");
  assert.match(n.support, /^Win rate holds at 38%/);
  assert.match(n.support, /“No response” is the most common reason deals are lost, behind 19 of 51\./);
});

test("one month ahead is called out as not yet a trend", () => {
  const oneMonth = [
    { month: "2026-06", created: 4, closed: 9 },
    { month: "2026-07", created: 4, closed: 9 },
    { month: "2026-08", created: 9, closed: 3 },
    { month: "2026-09", created: 1, closed: 0 },
  ];
  const n = salesNarrative({ ...base, monthly: oneMonth });
  assert.equal(n.siltingStreak, 1);
  assert.ok(n.siltingStreak < SILTING_STREAK_MONTHS);
  assert.equal(n.silting, false, "one month must not raise the warning flag");
  assert.equal(n.lead, "More deals opened than closed last month, which is not yet a trend.");
  assert.match(n.flowCaption, /^Created edged ahead of closed last month/);
});

test("a balanced pipeline says so instead of manufacturing a warning", () => {
  const n = salesNarrative({ ...base, monthly: monthly.map((m) => ({ ...m, created: 5, closed: 5 })) });
  assert.equal(n.silting, false);
  assert.equal(n.lead, "The pipeline is clearing as fast as it fills.");
  assert.match(n.flowCaption, /^Created and closed have kept pace/);
});

test("deals that exist but have never closed get their own verdict", () => {
  const n = salesNarrative({
    ...base,
    totalDeals: 11,
    openCount: 11,
    wonCount: 0,
    lostCount: 0,
    winRate: null,
    topLossReason: null,
    recent: { won: 0, lost: 0 },
    prior: { won: 0, lost: 0 },
    monthly: monthly.map((m) => ({ ...m, closed: 0 })),
  });
  assert.equal(n.lead, "Nothing has closed yet — 11 open deals and no win rate to judge them by.");
  assert.equal(n.support, "Nothing has closed yet, so there is no win rate to judge the pipeline by.");
  assert.equal(n.lossCaption, "No lost deals yet.");
});

test("an empty pipeline narrates nothing it cannot prove", () => {
  const n = salesNarrative({
    totalDeals: 0,
    openCount: 0,
    wonCount: 0,
    lostCount: 0,
    winRate: null,
    monthly: monthly.map((m) => ({ ...m, created: 0, closed: 0 })),
    currentMonth: "2026-09",
    recent: { won: 0, lost: 0 },
    prior: { won: 0, lost: 0 },
    topLossReason: null,
    overdueExpectedClose: 0,
    missingExpectedClose: 0,
  });
  assert.equal(n.lead, "No deals have been created yet.");
  assert.equal(n.silting, false);
  assert.equal(n.flowCaption, "No deals were created or closed in the last 6 months.");
  assert.equal(n.lossCaption, "No lost deals yet.");
  // No percentage, no count, no invented comparison anywhere in the output.
  assert.doesNotMatch(n.lead + n.support + n.flowCaption + n.lossCaption, /\d+%/);
});

test("a pipeline whose only activity is this month refuses to claim a trend either way", () => {
  const n = salesNarrative({
    ...base,
    monthly: [...monthly.slice(0, 5).map((m) => ({ ...m, created: 0, closed: 0 })), { month: "2026-09", created: 4, closed: 1 }],
  });
  assert.equal(n.siltingStreak, 0);
  assert.equal(n.lead, "The pipeline has been quiet — nothing opened or closed in any completed month of the last six.");
  // The bars are not empty, so the caption still describes them.
  assert.match(n.flowCaption, /^Created and closed have kept pace/);
});

test("an unowned open book is named as a coverage gap, and silence when there is none", () => {
  assert.equal(unownedClause(0), null);
  assert.equal(unownedClause(-1), null, "a negative count is nonsense, not a sentence");
  assert.equal(unownedClause(1), "1 open deal has no owner, so nobody is following it up.");
  assert.equal(unownedClause(1200), "1,200 open deals have no owner, so nobody is following them up.");
});
