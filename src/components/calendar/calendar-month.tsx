"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  startOfMonth,
  endOfMonth,
  startOfWeek,
  endOfWeek,
  eachDayOfInterval,
  isSameMonth,
  isSameDay,
  format,
} from "date-fns";
import { cn } from "@/lib/utils";
import { CALENDAR_KIND_META, type CalendarEvent } from "@/lib/calendar/calendar-meta";

const WEEKDAYS_MON = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKDAYS_SUN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function groupByDay(events: CalendarEvent[]): Map<string, CalendarEvent[]> {
  const m = new Map<string, CalendarEvent[]>();
  for (const e of events) {
    const key = format(new Date(e.date), "yyyy-MM-dd");
    const list = m.get(key);
    if (list) list.push(e);
    else m.set(key, [e]);
  }
  return m;
}

/** A month grid. `compact` renders dots only (for the dashboard mini-month). */
export function CalendarMonth({
  month,
  events,
  compact = false,
  maxChips = 3,
  weekStartsOn = 1,
  workingDays,
  onSelect,
}: {
  month: Date;
  events: CalendarEvent[];
  compact?: boolean;
  maxChips?: number;
  weekStartsOn?: 0 | 1;
  /** Days (0–6, 0 = Sun) considered working; others are shaded. Undefined = no shading. */
  workingDays?: number[];
  /** When set, clicking an event chip opens the detail modal instead of navigating. */
  onSelect?: (e: CalendarEvent) => void;
}) {
  const byDay = groupByDay(events);
  const gridStart = startOfWeek(startOfMonth(month), { weekStartsOn });
  const gridEnd = endOfWeek(endOfMonth(month), { weekStartsOn });
  const days = eachDayOfInterval({ start: gridStart, end: gridEnd });
  // Resolve "today" only after mount so SSR and the first client render agree
  // (no hydration mismatch on the highlighted cell); the timer keeps the setState
  // out of the effect body per the enforced no-setState-in-effect rule.
  const [today, setToday] = useState<Date | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setToday(new Date()), 0);
    return () => clearTimeout(t);
  }, []);
  const weekdays = weekStartsOn === 0 ? WEEKDAYS_SUN : WEEKDAYS_MON;
  const workSet = workingDays && workingDays.length ? new Set(workingDays) : null;

  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="grid grid-cols-7 border-b bg-muted/40 text-center text-xs font-medium text-muted-foreground">
        {weekdays.map((d) => (
          <div key={d} className="py-1.5">
            {compact ? d[0] : d}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((day) => {
          const key = format(day, "yyyy-MM-dd");
          const dayEvents = byDay.get(key) ?? [];
          const inMonth = isSameMonth(day, month);
          const isToday = today ? isSameDay(day, today) : false;
          const nonWorking = workSet ? !workSet.has(day.getDay()) : false;
          return (
            <div
              key={key}
              className={cn(
                "border-b border-r p-1 last:border-r-0",
                compact ? "min-h-[44px]" : "min-h-[104px]",
                !inMonth && "bg-muted/20 text-muted-foreground",
                inMonth && nonWorking && "bg-muted/30",
              )}
            >
              <div className="flex items-center justify-between px-0.5">
                <span
                  className={cn(
                    "inline-flex size-5 items-center justify-center rounded-full text-xs tabular-nums",
                    isToday && "bg-primary font-medium text-primary-foreground",
                  )}
                >
                  {format(day, "d")}
                </span>
                {compact && dayEvents.length > 0 ? (
                  <span className="flex gap-0.5">
                    {[...new Set(dayEvents.map((e) => e.kind))].slice(0, 4).map((k) => (
                      <span key={k} className={cn("size-1.5 rounded-full", CALENDAR_KIND_META[k].dot)} />
                    ))}
                  </span>
                ) : null}
              </div>

              {!compact ? (
                <div className="mt-1 space-y-0.5">
                  {dayEvents.slice(0, maxChips).map((e) =>
                    onSelect ? (
                      <button
                        key={e.id}
                        type="button"
                        onClick={() => onSelect(e)}
                        title={e.title}
                        className={cn(
                          "block w-full truncate rounded outline-none focus-visible:ring-3 focus-visible:ring-ring/50 px-1.5 py-0.5 text-left text-xs leading-tight hover:underline",
                          CALENDAR_KIND_META[e.kind].chip,
                        )}
                      >
                        {e.title}
                      </button>
                    ) : (
                      <Link
                        key={e.id}
                        href={e.href}
                        title={e.title}
                        className={cn(
                          "block truncate rounded px-1.5 py-0.5 text-xs leading-tight hover:underline",
                          CALENDAR_KIND_META[e.kind].chip,
                        )}
                      >
                        {e.title}
                      </Link>
                    ),
                  )}
                  {dayEvents.length > maxChips ? (
                    <div className="px-1.5 text-xs text-muted-foreground">+{dayEvents.length - maxChips} more</div>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
