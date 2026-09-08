/**
 * Calendar vocabulary — the event shape and the per-kind labels/colours.
 *
 * Separate from calendar.ts because the whole calendar UI is client-side and
 * needs these, while calendar.ts opens a database connection to build the feed.
 * Together in one module, five client components importing nothing but a colour
 * lookup pulled PGlite (an embedded Postgres in WebAssembly), the Neon driver,
 * Drizzle and every schema file into the browser bundle on /calendar and
 * /dashboard.
 *
 * So the rule this file exists to enforce: nothing here may import anything.
 * Pure data and types only.
 */

/**
 * Which slice of the calendar to show:
 *  - "both" (default): everything the viewer can see
 *  - "shared": the team calendar — shared events + scheduled automation sends
 *  - "personal": just the viewer's own — their events, tasks, follow-ups, deals
 */
export type CalendarViewFilter = "both" | "shared" | "personal";

export type CalendarKind = "task" | "follow_up" | "automation" | "deal" | "event";

export interface CalendarEvent {
  id: string;
  kind: CalendarKind;
  date: string; // ISO timestamp (the due/follow-up/wake/close moment)
  title: string;
  customerKey: string | null;
  customerName: string | null;
  href: string;
  priority?: string | null;
  count?: number;
  /** Real calendar events only. */
  location?: string | null;
  eventKind?: string | null; // meeting | call | visit | other
  endsAt?: string | null;
  isPrivate?: boolean; // real calendar events only
  notes?: string | null; // real calendar events only — loaded so the editor round-trips it
}

export const CALENDAR_KIND_META: Record<CalendarKind, { label: string; dot: string; chip: string }> = {
  task: { label: "Task", dot: "bg-blue-600", chip: "bg-blue-500/10 text-blue-700 dark:text-blue-300" },
  follow_up: { label: "Follow-up", dot: "bg-violet-600", chip: "bg-violet-500/10 text-violet-700 dark:text-violet-300" },
  automation: { label: "Automation", dot: "bg-emerald-600", chip: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
  deal: { label: "Deal", dot: "bg-amber-600", chip: "bg-amber-500/10 text-amber-700 dark:text-amber-300" },
  event: { label: "Event", dot: "bg-rose-600", chip: "bg-rose-500/10 text-rose-700 dark:text-rose-300" },
};
