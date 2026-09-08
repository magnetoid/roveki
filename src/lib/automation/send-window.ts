/**
 * Send-time shaping for automations (pure, no deps): quiet hours, working-day
 * rolls, and wait-until targeting — all in WALL-CLOCK terms of the project
 * timezone via Intl (DST-correct; no date libraries). The engine consumes this
 * through the shapeSendTime seam only.
 */

export const DEFAULT_TZ = "Europe/London";

export interface SendWindowConfig {
  timezone: string;
  /** 0–6, 0 = Sunday. Empty/undefined = every day. */
  workingDays?: number[];
  /** Wall-clock window in which nothing sends, e.g. {start:"21:00", end:"08:00"}
   * (may wrap midnight). Null/undefined = no quiet hours. */
  quietHours?: { start: string; end: string } | null;
}

const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function wallParts(date: Date, tz: string): { minutes: number; dow: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour12: false,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(date);
  let hh = 0;
  let mm = 0;
  let dow = 0;
  for (const p of parts) {
    if (p.type === "hour") hh = Number(p.value) % 24; // "24" at midnight in some ICU versions
    else if (p.type === "minute") mm = Number(p.value);
    else if (p.type === "weekday") dow = DOW[p.value] ?? 0;
  }
  return { minutes: hh * 60 + mm, dow };
}

function parseHm(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh > 23 || mm > 59) return null;
  return hh * 60 + mm;
}

const DAY_MS = 86_400_000;

/** The instant whose wall clock in `tz` reads hh:mm, nearest to `date`'s day.
 * Two-pass diff correction keeps it exact across DST transitions. */
function atWallTime(date: Date, tz: string, targetMin: number): Date {
  let t = date;
  for (let i = 0; i < 3; i++) {
    const w = wallParts(t, tz);
    const diff = targetMin - w.minutes;
    if (diff === 0) return t;
    t = new Date(t.getTime() + diff * 60_000);
  }
  return t;
}

/** Inside the quiet window? Handles windows that wrap midnight. */
function inQuiet(minutes: number, start: number, end: number): boolean {
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

/** Next instant at-or-after `date` whose wall clock reads the window end. */
function rollToQuietEnd(date: Date, tz: string, endMin: number): Date {
  let t = atWallTime(date, tz, endMin);
  if (t.getTime() <= date.getTime()) t = atWallTime(new Date(t.getTime() + DAY_MS), tz, endMin);
  return t;
}

/**
 * Shape a moment the engine wants to act:
 *  - "send": defer out of quiet hours only. A send already due fires whatever
 *    the weekday — matching today's behavior, where working days shape waits,
 *    not sends.
 *  - "wait": roll to a working day AND out of quiet hours (a wake at 02:00 on
 *    a Sunday moves to Monday's window start).
 * Returns the input instance when nothing applies.
 */
export function shapeSendTime(date: Date, cfg: SendWindowConfig, context: "wait" | "send"): Date {
  const tz = cfg.timezone || DEFAULT_TZ;
  const quiet = cfg.quietHours ? { start: parseHm(cfg.quietHours.start), end: parseHm(cfg.quietHours.end) } : null;
  const quietOk = quiet && quiet.start != null && quiet.end != null && quiet.start !== quiet.end;
  const workSet = context === "wait" && cfg.workingDays?.length ? new Set(cfg.workingDays) : null;

  let t = date;
  // A quiet-end can land on a non-working day and a working-day roll can land
  // inside quiet hours — iterate to a fixed point (bounded; each pass only
  // moves forward).
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    if (workSet) {
      for (let i = 0; i < 7 && !workSet.has(wallParts(t, tz).dow); i++) {
        t = new Date(t.getTime() + DAY_MS);
        moved = true;
      }
    }
    if (quietOk) {
      const w = wallParts(t, tz);
      if (inQuiet(w.minutes, quiet!.start!, quiet!.end!)) {
        t = rollToQuietEnd(t, tz, quiet!.end!);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return t;
}

/**
 * Resolve a wait step's richer targeting: after the base delay, optionally
 * land on a specific weekday and/or wall-clock time (next occurrence at or
 * after the base moment; a same-day target already past rolls a day — or a
 * week when pinned to a weekday).
 */
export function nextWaitOccurrence(
  after: Date,
  opts: { untilTime?: string; untilDow?: number },
  timezone: string,
): Date {
  const tz = timezone || DEFAULT_TZ;
  const targetMin = opts.untilTime ? parseHm(opts.untilTime) : null;
  let t = after;

  if (opts.untilDow != null && opts.untilDow >= 0 && opts.untilDow <= 6) {
    for (let i = 0; i < 7 && wallParts(t, tz).dow !== opts.untilDow; i++) {
      t = new Date(t.getTime() + DAY_MS);
    }
  }
  if (targetMin != null) {
    let c = atWallTime(t, tz, targetMin);
    if (c.getTime() < after.getTime()) {
      c = atWallTime(new Date(c.getTime() + (opts.untilDow != null ? 7 : 1) * DAY_MS), tz, targetMin);
    }
    t = c;
  }
  return t;
}

/** The wall-clock date key ("YYYY-MM-DD") of an instant in `tz`. */
export function wallDateKey(date: Date, tz: string = DEFAULT_TZ): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** "MM-DD" anniversary key(s) for the daily date-trigger scan: the wall date in
 * `tz`, `daysBefore` calendar days from now. Walks forward from UTC NOON of
 * today's wall date — noon is immune to DST hour-shifts, so "+N days" always
 * lands on the intended calendar day. On Feb 28 of a NON-leap year the result
 * also includes "02-29", so leap-day customers get an anniversary every year
 * instead of one year in four. */
export function anniversaryKeys(now: Date, daysBefore: number, tz: string = DEFAULT_TZ): string[] {
  const [y, m, d] = wallDateKey(now, tz).split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1, d, 12) + Math.max(0, Math.round(daysBefore)) * DAY_MS);
  const year = target.getUTCFullYear();
  const key = `${String(target.getUTCMonth() + 1).padStart(2, "0")}-${String(target.getUTCDate()).padStart(2, "0")}`;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return key === "02-28" && !leap ? [key, "02-29"] : [key];
}
