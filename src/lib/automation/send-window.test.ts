import { test } from "node:test";
import assert from "node:assert/strict";
import { shapeSendTime, nextWaitOccurrence, anniversaryKeys, wallDateKey, type SendWindowConfig } from "./send-window";

/**
 * Wall-clock send-time shaping, pinned on BOTH UK offsets: winter (GMT,
 * UTC+0) and summer (BST, UTC+1). London wall time equals UTC only in winter.
 */
const TZ = "Europe/London";
const cfg = (over: Partial<SendWindowConfig> = {}): SendWindowConfig => ({
  timezone: TZ,
  quietHours: { start: "21:00", end: "08:00" },
  ...over,
});

// Winter (GMT): wall time is UTC. Summer (BST): wall time is UTC + 1h.
const winterNight = new Date("2026-01-14T23:30:00Z"); // Wed 23:30 wall
const summerNight = new Date("2026-07-15T22:30:00Z"); // Wed 23:30 wall (BST)

test("send inside quiet hours defers to the window end (GMT + BST exact)", () => {
  const w = shapeSendTime(winterNight, cfg(), "send");
  assert.equal(w.toISOString(), "2026-01-15T08:00:00.000Z"); // 08:00 wall = 08:00Z
  const s = shapeSendTime(summerNight, cfg(), "send");
  assert.equal(s.toISOString(), "2026-07-16T07:00:00.000Z"); // 08:00 wall = 07:00Z
});

test("send outside quiet hours passes through untouched", () => {
  const noonWinter = new Date("2026-01-14T12:00:00Z");
  assert.equal(shapeSendTime(noonWinter, cfg(), "send"), noonWinter);
  const early = new Date("2026-07-15T02:00:00Z"); // 03:00 wall → inside 21–08 window
  assert.notEqual(shapeSendTime(early, cfg(), "send").getTime(), early.getTime());
});

test("non-wrapping window works too", () => {
  const oneToTwo = cfg({ quietHours: { start: "13:00", end: "14:00" } });
  const inWin = new Date("2026-01-14T13:30:00Z");
  assert.equal(shapeSendTime(inWin, oneToTwo, "send").toISOString(), "2026-01-14T14:00:00.000Z");
  const outWin = new Date("2026-01-14T14:30:00Z");
  assert.equal(shapeSendTime(outWin, oneToTwo, "send"), outWin);
});

test("'send' ignores working days; 'wait' rolls them", () => {
  const saturdayNoon = new Date("2026-01-17T12:00:00Z"); // Sat
  const c = cfg({ workingDays: [1, 2, 3, 4, 5], quietHours: null });
  assert.equal(shapeSendTime(saturdayNoon, c, "send"), saturdayNoon);
  const rolled = shapeSendTime(saturdayNoon, c, "wait");
  assert.equal(new Date(rolled).getUTCDay(), 1); // Monday
});

test("'wait' composes: weekend + quiet night lands at Monday window-end", () => {
  const saturdayNight = new Date("2026-01-17T23:00:00Z"); // Sat 23:00 wall, quiet
  const c = cfg({ workingDays: [1, 2, 3, 4, 5] });
  const t = shapeSendTime(saturdayNight, c, "wait");
  // Sat 23:00 → work-roll to Mon 23:00 → quiet-roll to Tue 08:00? No: Mon 23:00
  // is quiet → end 08:00 Tue, but Tue is a working day → stable.
  assert.equal(t.toISOString(), "2026-01-20T08:00:00.000Z");
  assert.equal(t.getUTCDay(), 2);
});

test("no quiet hours + no working days = identity", () => {
  const d = new Date("2026-01-14T23:30:00Z");
  assert.equal(shapeSendTime(d, { timezone: TZ, quietHours: null }, "send"), d);
  assert.equal(shapeSendTime(d, { timezone: TZ, quietHours: null }, "wait"), d);
});

test("degenerate window (start same as end) is ignored", () => {
  const d = new Date("2026-01-14T23:30:00Z");
  assert.equal(shapeSendTime(d, cfg({ quietHours: { start: "08:00", end: "08:00" } }), "send"), d);
});

test("nextWaitOccurrence untilTime: same day when ahead, next day when past (BST exact)", () => {
  const morning = new Date("2026-07-15T06:00:00Z"); // 07:00 wall
  const at10 = nextWaitOccurrence(morning, { untilTime: "10:00" }, TZ);
  assert.equal(at10.toISOString(), "2026-07-15T09:00:00.000Z"); // 10:00 BST wall
  const evening = new Date("2026-07-15T18:00:00Z"); // 19:00 wall, 10:00 already past
  const next10 = nextWaitOccurrence(evening, { untilTime: "10:00" }, TZ);
  assert.equal(next10.toISOString(), "2026-07-16T09:00:00.000Z");
});

test("nextWaitOccurrence untilDow: rolls to the weekday; same-day-past pins next week", () => {
  const wed = new Date("2026-01-14T12:00:00Z");
  const mon = nextWaitOccurrence(wed, { untilDow: 1 }, TZ);
  assert.equal(mon.getUTCDay(), 1);
  assert.ok(mon.getTime() > wed.getTime());
  // Wednesday 12:00 targeting Wednesday 09:00 → NEXT Wednesday 09:00.
  const nextWed = nextWaitOccurrence(wed, { untilDow: 3, untilTime: "09:00" }, TZ);
  assert.equal(nextWed.toISOString(), "2026-01-21T09:00:00.000Z");
  // Wednesday 08:00 targeting Wednesday 09:00 → SAME day.
  const sameDay = nextWaitOccurrence(new Date("2026-01-14T08:00:00Z"), { untilDow: 3, untilTime: "09:00" }, TZ);
  assert.equal(sameDay.toISOString(), "2026-01-14T09:00:00.000Z");
});

test("nextWaitOccurrence with neither field is identity", () => {
  const d = new Date("2026-01-14T12:00:00Z");
  assert.equal(nextWaitOccurrence(d, {}, TZ), d);
});

test("wallDateKey uses the LONDON wall date, not the UTC date", () => {
  // 23:30 UTC in July is 00:30 BST the NEXT day in London.
  assert.equal(wallDateKey(new Date("2026-07-15T23:30:00Z"), TZ), "2026-07-16");
  assert.equal(wallDateKey(new Date("2026-01-14T23:30:00Z"), TZ), "2026-01-14");
});

test("anniversaryKeys: plain days, month roll, and the daysBefore offset", () => {
  assert.deepEqual(anniversaryKeys(new Date("2026-01-14T12:00:00Z"), 0, TZ), ["01-14"]);
  assert.deepEqual(anniversaryKeys(new Date("2026-01-31T12:00:00Z"), 1, TZ), ["02-01"]);
  assert.deepEqual(anniversaryKeys(new Date("2026-07-10T12:00:00Z"), 5, TZ), ["07-15"]);
});

test("anniversaryKeys: BST midnight — the London date wins", () => {
  // 23:30 UTC on 15 Jul is already 16 Jul in London.
  assert.deepEqual(anniversaryKeys(new Date("2026-07-15T23:30:00Z"), 0, TZ), ["07-16"]);
});

test("anniversaryKeys: BST-end night stays calendar-exact across the clock change", () => {
  // 25 Oct 2026 00:30 BST (= 24 Oct 23:30 UTC); BST ends later that morning.
  // +1 calendar day must be the 26th — naive +24h instant math would say the 25th.
  assert.deepEqual(anniversaryKeys(new Date("2026-10-24T23:30:00Z"), 1, TZ), ["10-26"]);
});

test("anniversaryKeys: leap-day customers are honoured every year", () => {
  // 2026 is not a leap year → Feb 28 also covers the Feb 29 cohort.
  assert.deepEqual(anniversaryKeys(new Date("2026-02-28T12:00:00Z"), 0, TZ), ["02-28", "02-29"]);
  assert.deepEqual(anniversaryKeys(new Date("2026-02-26T12:00:00Z"), 2, TZ), ["02-28", "02-29"]);
  // 2028 is a leap year → Feb 28 is just Feb 28 (Feb 29 gets its own day).
  assert.deepEqual(anniversaryKeys(new Date("2028-02-28T12:00:00Z"), 0, TZ), ["02-28"]);
  assert.deepEqual(anniversaryKeys(new Date("2028-02-28T12:00:00Z"), 1, TZ), ["02-29"]);
});
