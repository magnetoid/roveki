"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import {
  addMonths,
  subMonths,
  startOfMonth,
  endOfMonth,
  startOfWeek,
  endOfWeek,
  format,
} from "date-fns";
import { CalendarDaysIcon, ChevronLeftIcon, ChevronRightIcon, ListIcon, LockIcon, UsersIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CalendarMonth } from "./calendar-month";
import { AgendaList } from "./agenda-list";
import { NewEventDialog } from "./new-event-dialog";
import { EventDetailModal } from "./event-detail-modal";
import { CALENDAR_KIND_META, type CalendarEvent, type CalendarKind, type CalendarViewFilter } from "@/lib/calendar/calendar-meta";

const KINDS: CalendarKind[] = ["event", "task", "follow_up", "automation", "deal"];

const VIEW_OPTIONS: { value: CalendarViewFilter; label: string; title: string }[] = [
  { value: "personal", label: "Personal", title: "Just your own events, tasks, follow-ups and deals" },
  { value: "shared", label: "Shared", title: "The team's shared calendar + scheduled automation sends" },
  { value: "both", label: "Both", title: "Personal + shared — everything you can see" },
];

export function CalendarView({
  initialMonthIso,
  initialEvents,
  scope,
  weekStartsOn = 1,
  workingDays,
}: {
  initialMonthIso: string;
  initialEvents: CalendarEvent[];
  scope: "me" | "all";
  weekStartsOn?: 0 | 1;
  workingDays?: number[];
}) {
  const [month, setMonth] = useState(() => new Date(initialMonthIso));
  const [events, setEvents] = useState<CalendarEvent[]>(initialEvents);
  const [view, setView] = useState<"month" | "agenda">("month");
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<CalendarEvent | null>(null);
  const [viewFilter, setViewFilter] = useState<CalendarViewFilter>("both");

  // Restore the saved view on mount (client-only → no hydration mismatch). Deferred
  // via setTimeout so no state update runs in the synchronous effect body.
  useEffect(() => {
    const id = setTimeout(() => {
      const v = window.localStorage.getItem("roveki-calendar-view");
      if (v === "shared" || v === "personal") setViewFilter(v);
    }, 0);
    return () => clearTimeout(id);
  }, []);

  const changeView = useCallback((v: CalendarViewFilter) => {
    setViewFilter(v);
    try {
      window.localStorage.setItem("roveki-calendar-view", v);
    } catch {
      /* private mode / storage disabled — non-fatal */
    }
  }, []);

  const load = useCallback(
    async (m: Date) => {
      const from = startOfWeek(startOfMonth(m), { weekStartsOn });
      const to = endOfWeek(endOfMonth(m), { weekStartsOn });
      setLoading(true);
      try {
        const res = await fetch(
          `/api/calendar?from=${from.toISOString()}&to=${to.toISOString()}&scope=${scope}&view=${viewFilter}`,
        );
        const data = (await res.json().catch(() => ({}))) as { events?: CalendarEvent[] };
        setEvents(data.events ?? []);
      } finally {
        setLoading(false);
      }
    },
    [scope, weekStartsOn, viewFilter],
  );

  // Refetch whenever the month changes (skip the very first render — server gave
  // us initial data). Deferred via setTimeout so no state updates run in the
  // synchronous effect body.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const id = setTimeout(() => load(month), 0);
    return () => clearTimeout(id);
  }, [month, load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon-sm" onClick={() => setMonth((m) => subMonths(m, 1))} aria-label="Previous month">
            <ChevronLeftIcon className="size-4" />
          </Button>
          <div className="min-w-[150px] text-center text-base font-medium">{format(month, "MMMM yyyy")}</div>
          <Button variant="outline" size="icon-sm" onClick={() => setMonth((m) => addMonths(m, 1))} aria-label="Next month">
            <ChevronRightIcon className="size-4" />
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setMonth(new Date())}>
            Today
          </Button>
          {loading ? <span className="text-xs text-muted-foreground">Loading…</span> : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-md border p-0.5" role="group" aria-label="Calendar view">
            {VIEW_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                onClick={() => changeView(o.value)}
                aria-pressed={viewFilter === o.value}
                title={o.title}
                className={cn(
                  "rounded px-2 py-1 text-sm transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  viewFilter === o.value ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {o.label}
              </button>
            ))}
          </div>
          <NewEventDialog onCreated={() => load(month)} />
          <div className="flex items-center gap-1 rounded-md border p-0.5">
            <button
              type="button"
              onClick={() => setView("month")}
              className={cn("inline-flex items-center gap-1 rounded px-2 py-1 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50", view === "month" ? "bg-muted font-medium" : "text-muted-foreground")}
            >
              <CalendarDaysIcon className="size-4" /> Month
            </button>
            <button
              type="button"
              onClick={() => setView("agenda")}
              className={cn("inline-flex items-center gap-1 rounded px-2 py-1 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50", view === "agenda" ? "bg-muted font-medium" : "text-muted-foreground")}
            >
              <ListIcon className="size-4" /> Agenda
            </button>
          </div>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {KINDS.map((k) => (
          <span key={k} className="flex items-center gap-1.5">
            <span className={cn("size-2 rounded-full", CALENDAR_KIND_META[k].dot)} />
            {CALENDAR_KIND_META[k].label}
          </span>
        ))}
        <span className="mx-1 hidden h-3 w-px bg-border sm:inline-block" />
        <span className="flex items-center gap-1.5">
          <UsersIcon className="size-3.5" /> Company — everyone
        </span>
        <span className="flex items-center gap-1.5">
          <LockIcon className="size-3.5" /> Private — only you
        </span>
      </div>

      {view === "month" ? (
        <CalendarMonth month={month} events={events} weekStartsOn={weekStartsOn} workingDays={workingDays} onSelect={setSelected} />
      ) : (
        <AgendaList events={events} onSelect={setSelected} />
      )}

      <EventDetailModal key={selected?.id ?? "none"} event={selected} onClose={() => setSelected(null)} onChanged={() => load(month)} />
    </div>
  );
}
