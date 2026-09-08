/**
 * Shared SQL for the store's local calendar (Europe/London), so "today" and day
 * boundaries match the UK business day rather than UTC. Postgres/Neon and PGlite
 * both default their session timezone to UTC, so a bare `date_trunc('day', now())`
 * gives UTC midnight — off by up to an hour (during BST) from the local day.
 *
 * `now() AT TIME ZONE 'Europe/London'` converts to the local wall clock (a naive
 * timestamp); truncating gives local midnight; the second `AT TIME ZONE` turns
 * that naive local time back into the correct timestamptz instant, so it can be
 * compared against timestamptz columns (due_at, completed_at, …).
 */
export const LOCAL_TODAY_START = `(date_trunc('day', now() AT TIME ZONE 'Europe/London') AT TIME ZONE 'Europe/London')`;

/**
 * The instant the local day ENDS (= tomorrow's local midnight).
 *
 * Use this instead of `LOCAL_TODAY_START + interval '1 day'`. That looks
 * equivalent and is, for 363 days a year — but `+ interval '1 day'` on a
 * timestamptz is evaluated in the SESSION timezone (UTC here), so it adds a fixed
 * 24 hours rather than "one local day". Across a DST change the local day is 23 or
 * 25 hours, so the window drifted by an hour: on 2026-10-25 a task due 23:30
 * London fell OUTSIDE "today" yet wasn't overdue either — it vanished from the
 * badge counts and the digest entirely. Adding the day INSIDE the naive local
 * window (before converting back) keeps the boundary on real local midnight.
 */
export const LOCAL_TOMORROW_START = `((date_trunc('day', now() AT TIME ZONE 'Europe/London') + interval '1 day') AT TIME ZONE 'Europe/London')`;

/**
 * The instant a yyyy-MM-dd calendar day STARTS in Europe/London.
 *
 * `new Date("yyyy-MM-ddT00:00:00")` is midnight in the SERVER's timezone (UTC on
 * Vercel) — during BST that is 01:00 London, so a date-picker window built from
 * it was misaligned by an hour from every London-bucketed query above (the first
 * local hour of the first day fell outside the window). London is only ever
 * UTC+0 (GMT) or UTC+1 (BST), so try both candidate instants and return the one
 * whose London wall-clock reads exactly 00:00 on the requested day — this stays
 * correct even on the two DST-transition days.
 */
export function londonDayStart(day?: string | null): Date | undefined {
  if (!day) return undefined;
  const base = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(base)) return undefined;
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  for (const offsetMs of [0, 3_600_000]) {
    const candidate = new Date(base - offsetMs);
    const wall = fmt.format(candidate); // "yyyy-MM-dd, 00:00" when it's local midnight
    if (wall.startsWith(day) && wall.endsWith("00:00")) return candidate;
  }
  return new Date(base); // unreachable for valid dates; safe fallback
}

/**
 * The instant the NEXT London day starts — the exclusive end for a picker range
 * whose last selected day is `day`. Not `londonDayStart(day) + 24h`: across a
 * DST change the local day is 23 or 25 hours (see LOCAL_TOMORROW_START above),
 * so the next day's own midnight is resolved instead.
 */
export function londonDayAfter(day?: string | null): Date | undefined {
  if (!day) return undefined;
  const base = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(base)) return undefined;
  const next = new Date(base + 86_400_000).toISOString().slice(0, 10);
  return londonDayStart(next);
}

/** Today's calendar date in Europe/London as yyyy-MM-dd — the store's "today"
 * regardless of server timezone (Neon/Vercel run UTC). */
export function londonToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** The instant the CURRENT calendar quarter starts in Europe/London. Computing it
 * from server-local Date parts put the first BST hour of a quarter in the wrong
 * one (audit #26). */
export function londonQuarterStart(now: Date = new Date()): Date {
  const [y, m] = londonToday(now).split("-").map(Number);
  const qFirstMonth = Math.floor((m - 1) / 3) * 3 + 1; // 1,4,7,10
  const firstDay = `${y}-${String(qFirstMonth).padStart(2, "0")}-01`;
  return londonDayStart(firstDay) ?? new Date(firstDay + "T00:00:00Z");
}
