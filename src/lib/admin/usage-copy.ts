import { appLocale } from "@/lib/format";
/**
 * The Super Admin usage narration — the sentence at the top of /admin and the
 * caption above the activity chart.
 *
 * The redesign's stated job for this screen is answering "is the team actually
 * using it?", which means the page has to say so in words before it draws a
 * line. ADR 0016 says a narrated number is one the SQL computed and the page
 * reads aloud: everything here is arithmetic over values `getUsageOverview()`
 * already queried, so the wording can never outrun its inputs and there is no
 * model call in the render path.
 *
 * Pure module: no imports, no I/O, no `Date.now()` — the clock is an argument
 * so the copy is testable without freezing time.
 */

/** An account that has done nothing for this long is worth naming. Two weeks,
 *  because one week catches every holiday and every training course. */
export const IDLE_DAYS = 14;

/** Below this the weekday/weekend difference is noise, and saying "weekends dip"
 *  about a 4% gap invents a pattern out of rounding. */
const WEEKEND_BAND_PCT = 10;

/** A weekly rhythm needs at least two of them before it is a rhythm. */
const MIN_SPAN_DAYS = 14;

const MS_DAY = 86_400_000;

/** Locale-fixed so the server render and the test agree on separators. */
const n = (v: number) => v.toLocaleString(appLocale());

export interface UsageDay {
  /** London calendar day, "YYYY-MM-DD". */
  iso: string;
  /** Audit-log rows recorded on that day. */
  y: number;
}

export interface UsageAccount {
  /** Display name already resolved by the caller (name, else email). */
  label: string;
  /** ISO instant of the account's most recent audit row, or null for never. */
  lastActive: string | null;
}

export interface UsageCopyInput {
  /** Distinct staff who acted since London midnight. */
  activeToday: number;
  /** Distinct staff who acted in the last 7 days. */
  active7d: number;
  /** Audit-log rows in the last 7 days — includes system (cron) rows. */
  totalEvents7d: number;
  /** Audit-log rows in the last 30 days — includes system (cron) rows. */
  totalEvents30d: number;
  /** Successful sign-ins in the last 7 days. */
  logins7d: number;
  /** Events per London day, only for days that recorded any. */
  daily: UsageDay[];
  /** Every ACTIVE staff account, whether or not it has any activity. */
  accounts: UsageAccount[];
  /** Milliseconds since the epoch, from the caller. */
  now: number;
}

export interface UsageCopy {
  /** The bold opening clause of the header sentence. */
  lead: string;
  /** The because-clause, or "" when the roster has nothing to flag. */
  support: string;
  /** True when the audit log produced nothing at all over 30 days. */
  silent: boolean;
  /** Caption above the daily-activity chart — the finding, not the axis. */
  activityCaption: string;
  /** Display labels of the accounts the support clause is about. */
  idleLabels: string[];
}

/** Whole days between an ISO instant and `now`. Null when there is no instant —
 *  "never" is not a large number of days, it is a different fact. */
export function daysSince(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.floor((now - t) / MS_DAY);
}

/**
 * Whether an ACTIVE account looks unused. Exported because the roster draws a
 * warning glyph on exactly these rows: if the glyph and the sentence used two
 * different thresholds the page would contradict itself in two places at once.
 */
export function isIdle(lastActive: string | null, now: number): boolean {
  const d = daysSince(lastActive, now);
  return d == null || d >= IDLE_DAYS;
}

/** 0 = Sunday … 6 = Saturday for a "YYYY-MM-DD" London day. Read at midday UTC
 *  so no timezone offset can push the date onto its neighbour. */
function weekday(iso: string): number {
  return new Date(`${iso}T12:00:00Z`).getUTCDay();
}

const isWeekend = (dow: number) => dow === 0 || dow === 6;

/**
 * How far weekend days sit below weekday days, as a percentage of the weekday
 * mean — or null when there is no honest answer.
 *
 * Means are taken over CALENDAR days in the observed span, not over the rows
 * present: `daily` only carries days that recorded something, so dividing by
 * `rows.length` would quietly drop every silent Sunday and flatter the weekend.
 */
export function weekendGapPct(daily: UsageDay[]): number | null {
  if (daily.length < 2) return null;
  const first = Date.parse(`${daily[0].iso}T12:00:00Z`);
  const last = Date.parse(`${daily[daily.length - 1].iso}T12:00:00Z`);
  if (Number.isNaN(first) || Number.isNaN(last) || last < first) return null;

  const spanDays = Math.round((last - first) / MS_DAY) + 1;
  if (spanDays < MIN_SPAN_DAYS) return null;

  let weekendDays = 0;
  for (let i = 0; i < spanDays; i++) {
    if (isWeekend(new Date(first + i * MS_DAY).getUTCDay())) weekendDays++;
  }
  const weekdayDays = spanDays - weekendDays;
  if (weekendDays === 0 || weekdayDays === 0) return null;

  let weekendEvents = 0;
  let weekdayEvents = 0;
  for (const d of daily) {
    if (isWeekend(weekday(d.iso))) weekendEvents += d.y;
    else weekdayEvents += d.y;
  }
  const weekdayMean = weekdayEvents / weekdayDays;
  if (weekdayMean <= 0) return null;

  return Math.round(((weekdayMean - weekendEvents / weekendDays) / weekdayMean) * 100);
}

/** "3 accounts" / "1 account" — the plural is part of the sentence, not a hack. */
const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

export function usageCopy(i: UsageCopyInput): UsageCopy {
  const accounts = i.accounts.length;
  const idle = i.accounts.filter((a) => isIdle(a.lastActive, i.now));
  const idleLabels = idle.map((a) => a.label);

  /* ---- the because-clause --------------------------------------------- */

  let support = "";
  if (idle.length === 1) {
    const days = daysSince(idle[0].lastActive, i.now);
    support =
      days == null
        ? `${idle[0].label} has no recorded activity at all.`
        : `${idle[0].label} has not been in for ${n(days)} days.`;
  } else if (idle.length > 1) {
    support = `${n(idle.length)} accounts have had no activity in over a fortnight.`;
  }

  /* ---- the chart caption ----------------------------------------------- */

  let activityCaption: string;
  if (i.daily.length === 0) {
    activityCaption = "No activity recorded in the last 30 days — the audit log is empty for that window.";
  } else {
    const days = i.daily.length;
    activityCaption =
      `${n(i.totalEvents30d)} ${plural(i.totalEvents30d, "event", "events")} across ` +
      `${n(days)} ${plural(days, "day", "days")} of the last 30, from the audit log.`;
    const gap = weekendGapPct(i.daily);
    if (gap != null && gap >= WEEKEND_BAND_PCT) {
      activityCaption += ` Weekends run about ${gap}% below weekdays — expected.`;
    } else if (gap != null && gap <= -WEEKEND_BAND_PCT) {
      activityCaption += ` Weekends run about ${-gap}% above weekdays, which is not the usual shape.`;
    }
  }

  /* ---- the headline ----------------------------------------------------- */

  // A silent log and an idle team look identical in the numbers, and
  // getUsageOverview() returns the same all-zero object when its query throws.
  // Saying "0 of 6 were active" over a broken query would be a confident lie.
  if (i.totalEvents30d === 0 && i.daily.length === 0) {
    return {
      lead: "No activity has been recorded in the audit log.",
      support: "Every usage figure below will read zero until it starts filling.",
      silent: true,
      activityCaption,
      idleLabels,
    };
  }

  if (accounts === 0) {
    return {
      lead: "No active staff accounts are on file, but the audit log is recording activity.",
      support: `${n(i.totalEvents7d)} ${plural(i.totalEvents7d, "action", "actions")} in the last 7 days came from system jobs or deactivated accounts.`,
      silent: false,
      activityCaption,
      idleLabels,
    };
  }

  const lead =
    `${n(i.activeToday)} of ${n(accounts)} staff ${plural(accounts, "account", "accounts")} ` +
    `${plural(i.activeToday, "was", "were")} active today and ${n(i.active7d)} in the last 7 days — ` +
    `${n(i.totalEvents7d)} ${plural(i.totalEvents7d, "action", "actions")} and ` +
    `${n(i.logins7d)} sign-${plural(i.logins7d, "in", "ins")}.`;

  return { lead, support, silent: false, activityCaption, idleLabels };
}
