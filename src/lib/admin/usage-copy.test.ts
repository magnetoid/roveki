import test from "node:test";
import assert from "node:assert/strict";
import { usageCopy, weekendGapPct, isIdle, daysSince, IDLE_DAYS, type UsageDay } from "./usage-copy";

/**
 * The /admin headline and chart caption are computed, never written (ADR 0016).
 * These tests pin the two things that make that worth doing: the sentence must
 * degrade honestly when there is nothing to say, and the "weekends dip" clause
 * must appear only when the data actually shows one.
 */

const NOW = Date.parse("2026-08-08T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

/** A dense 30-day series ending on the London day before NOW, with weekends at
 *  a third of weekday volume — the shape the design's caption describes. */
function series(opts: { weekday: number; weekend: number; days?: number } = { weekday: 300, weekend: 100 }): UsageDay[] {
  const days = opts.days ?? 30;
  const out: UsageDay[] = [];
  for (let i = days; i >= 1; i--) {
    const d = new Date(NOW - i * 86_400_000);
    const iso = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay();
    out.push({ iso, y: dow === 0 || dow === 6 ? opts.weekend : opts.weekday });
  }
  return out;
}

const base = {
  activeToday: 2,
  active7d: 3,
  totalEvents7d: 3_912,
  totalEvents30d: 14_208,
  logins7d: 23,
  daily: series(),
  accounts: [
    { label: "Ana Petrov", lastActive: daysAgo(0) },
    { label: "Marta Kovac", lastActive: daysAgo(0) },
    { label: "Dan Wells", lastActive: daysAgo(1) },
  ],
  now: NOW,
};

test("the headline counts accounts, actions and sign-ins from queried values", () => {
  const c = usageCopy(base);
  assert.equal(c.silent, false);
  assert.equal(
    c.lead,
    "2 of 3 staff accounts were active today and 3 in the last 7 days — 3,912 actions and 23 sign-ins.",
  );
  // Nobody is idle, so there is no because-clause to invent.
  assert.equal(c.support, "");
  assert.deepEqual(c.idleLabels, []);
});

test("a single staff account and a single action read as singulars", () => {
  const c = usageCopy({
    ...base,
    activeToday: 1,
    active7d: 1,
    totalEvents7d: 1,
    logins7d: 1,
    accounts: [{ label: "Ana Petrov", lastActive: daysAgo(0) }],
  });
  assert.equal(c.lead, "1 of 1 staff account was active today and 1 in the last 7 days — 1 action and 1 sign-in.");
});

test("one long-idle account is named, with the number of days it has been away", () => {
  const c = usageCopy({
    ...base,
    accounts: [...base.accounts, { label: "Nikola B.", lastActive: daysAgo(26) }],
  });
  assert.equal(c.support, "Nikola B. has not been in for 26 days.");
  assert.deepEqual(c.idleLabels, ["Nikola B."]);
});

test("an account that has never acted is described as such, not as 'NaN days'", () => {
  const c = usageCopy({ ...base, accounts: [...base.accounts, { label: "Sam Reed", lastActive: null }] });
  assert.equal(c.support, "Sam Reed has no recorded activity at all.");
});

test("several idle accounts are counted rather than listed", () => {
  const c = usageCopy({
    ...base,
    accounts: [
      ...base.accounts,
      { label: "Nikola B.", lastActive: daysAgo(26) },
      { label: "Sam Reed", lastActive: null },
    ],
  });
  assert.equal(c.support, "2 accounts have had no activity in over a fortnight.");
  assert.deepEqual(c.idleLabels, ["Nikola B.", "Sam Reed"]);
});

test("the idle threshold the sentence uses is the one the roster glyph uses", () => {
  assert.equal(isIdle(daysAgo(IDLE_DAYS - 1), NOW), false, "13 days is still in use");
  assert.equal(isIdle(daysAgo(IDLE_DAYS), NOW), true);
  assert.equal(isIdle(null, NOW), true, "never active counts as idle");
  assert.equal(daysSince(null, NOW), null, "never is not a number of days");
  assert.equal(daysSince("not-a-date", NOW), null);
});

test("an empty audit log says so instead of confidently reporting zeros", () => {
  const c = usageCopy({
    ...base,
    activeToday: 0,
    active7d: 0,
    totalEvents7d: 0,
    totalEvents30d: 0,
    logins7d: 0,
    daily: [],
  });
  assert.equal(c.silent, true);
  assert.equal(c.lead, "No activity has been recorded in the audit log.");
  assert.match(c.support, /read zero until it starts filling/);
  assert.match(c.activityCaption, /audit log is empty for that window/);
});

test("activity with no staff accounts on file is attributed to system jobs", () => {
  const c = usageCopy({ ...base, accounts: [] });
  assert.match(c.lead, /No active staff accounts are on file/);
  assert.match(c.support, /system jobs or deactivated accounts/);
});

test("the chart caption states the total, the coverage and the provenance", () => {
  const c = usageCopy(base);
  assert.match(c.activityCaption, /^14,208 events across 30 days of the last 30, from the audit log\./);
});

test("the weekend clause appears only when the dip is real", () => {
  // 300 weekday vs 100 weekend is a 67% gap — worth saying.
  const dip = usageCopy(base);
  assert.match(dip.activityCaption, /Weekends run about 67% below weekdays — expected\./);

  // 300 vs 290 is 3% — noise, and the caption must not dress it as a pattern.
  const flat = usageCopy({ ...base, daily: series({ weekday: 300, weekend: 290 }) });
  assert.doesNotMatch(flat.activityCaption, /Weekends/);
});

test("a short series makes no weekly claim at all", () => {
  assert.equal(weekendGapPct(series({ weekday: 300, weekend: 0, days: 6 })), null, "under a fortnight");
  assert.equal(weekendGapPct([]), null);
  assert.equal(weekendGapPct([{ iso: "2026-08-01", y: 10 }]), null, "one point is not a rhythm");
});

test("weekend means divide by calendar days, so silent weekends are not dropped", () => {
  // Weekdays only: every Saturday and Sunday is ABSENT from the series rather
  // than present as a zero. Averaging the rows would report no gap at all.
  const weekdaysOnly = series({ weekday: 300, weekend: 0 }).filter((d) => d.y > 0);
  assert.equal(weekendGapPct(weekdaysOnly), 100, "no weekend rows means a 100% weekend gap, not 0%");
});

test("a busier weekend than weekday is reported, not silently swallowed", () => {
  const c = usageCopy({ ...base, daily: series({ weekday: 100, weekend: 300 }) });
  assert.match(c.activityCaption, /Weekends run about 200% above weekdays, which is not the usual shape\./);
});
