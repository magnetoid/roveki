"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { startOfMonth, endOfMonth, startOfWeek, endOfWeek, format } from "date-fns";
import { RiArrowRightSLine } from "@/lib/icons/remix-shim";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CalendarMonth } from "@/components/calendar/calendar-month";
import type { CalendarEvent } from "@/lib/calendar/calendar-meta";

/** Compact current-month calendar for My Day — your dated work at a glance. */
export function CalendarWidget({ weekStartsOn = 1, workingDays }: { weekStartsOn?: 0 | 1; workingDays?: number[] }) {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  // Resolve the current month after mount so the SSR'd markup and the first client
  // render agree (no hydration mismatch on the month name / grid). setState is kept
  // out of the effect body (timer + fetch callback) per the no-setState-in-effect rule.
  const [month, setMonth] = useState<Date | null>(null);

  useEffect(() => {
    const m = new Date();
    const t = setTimeout(() => setMonth(m), 0);
    const from = startOfWeek(startOfMonth(m), { weekStartsOn });
    const to = endOfWeek(endOfMonth(m), { weekStartsOn });
    fetch(`/api/calendar?from=${from.toISOString()}&to=${to.toISOString()}&scope=me`)
      .then((r) => r.json())
      .then((d: { events?: CalendarEvent[] }) => setEvents(d.events ?? []))
      .catch(() => setEvents([]));
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="h-full">
      <CardHeader className="border-b border-border/60 pb-3 pt-4">
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="text-sm font-semibold leading-snug">{month ? format(month, "MMMM") : " "}</CardTitle>
          <Link href="/calendar" className="flex items-center gap-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground">
            Open calendar <RiArrowRightSLine className="size-4" />
          </Link>
        </div>
      </CardHeader>
      <CardContent className="pb-4 pt-3">
        {month ? (
          <CalendarMonth month={month} events={events} compact weekStartsOn={weekStartsOn} workingDays={workingDays} />
        ) : null}
      </CardContent>
    </div>
  );
}
