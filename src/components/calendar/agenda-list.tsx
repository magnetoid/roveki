"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { format, isSameDay } from "date-fns";
import { LockIcon, MapPinIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { capitalize } from "@/lib/format";
import { CALENDAR_KIND_META, type CalendarEvent } from "@/lib/calendar/calendar-meta";

/** Flat, date-grouped list of events — the agenda alternative to the month grid. */
export function AgendaList({ events, onSelect }: { events: CalendarEvent[]; onSelect?: (e: CalendarEvent) => void }) {
  // "Today" is resolved after mount, not during render — a render-time `new Date()`
  // trips react-hooks/purity and would freeze the highlight if left open past midnight.
  const [today, setToday] = useState<Date | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setToday(new Date()), 0);
    return () => clearTimeout(t);
  }, []);

  if (events.length === 0) {
    return <p className="py-12 text-center text-sm text-muted-foreground">Nothing scheduled in this range.</p>;
  }

  const groups: { day: string; date: Date; items: CalendarEvent[] }[] = [];
  for (const e of events) {
    const d = new Date(e.date);
    const last = groups[groups.length - 1];
    if (last && isSameDay(last.date, d)) last.items.push(e);
    else groups.push({ day: format(d, "EEE d MMM"), date: d, items: [e] });
  }

  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <div key={g.day}>
          <div className={cn("mb-1.5 text-sm font-medium", today && isSameDay(g.date, today) && "text-primary")}>
            {g.day}
            {today && isSameDay(g.date, today) ? " · Today" : ""}
          </div>
          <div className="space-y-1">
            {g.items.map((e) => {
              const meta = CALENDAR_KIND_META[e.kind];
              const isRealEvent = e.kind === "event";
              return (
                <div
                  key={e.id}
                  className="flex items-center gap-3 rounded-md border px-3 py-2 text-sm transition-colors hover:bg-muted/40"
                >
                  <span className={cn("size-2 shrink-0 rounded-full", meta.dot)} />
                  {isRealEvent ? (
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {format(new Date(e.date), "HH:mm")}
                      {e.endsAt ? `–${format(new Date(e.endsAt), "HH:mm")}` : ""}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onSelect?.(e)}
                    className="min-w-0 flex-1 truncate text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 hover:underline"
                  >
                    {e.title}
                  </button>
                  {isRealEvent && e.isPrivate ? (
                    <LockIcon className="size-3.5 shrink-0 text-muted-foreground" aria-label="Private event" />
                  ) : null}
                  {isRealEvent && e.location ? (
                    <span className="hidden shrink-0 items-center gap-1 text-xs text-muted-foreground sm:flex">
                      <MapPinIcon className="size-3.5" />
                      <span className="max-w-[160px] truncate">{e.location}</span>
                    </span>
                  ) : null}
                  {e.customerKey && e.customerName ? (
                    <Link
                      href={`/contacts/${encodeURIComponent(e.customerKey)}`}
                      className="shrink-0 text-xs text-muted-foreground hover:text-foreground hover:underline"
                    >
                      {e.customerName}
                    </Link>
                  ) : e.customerName ? (
                    <span className="shrink-0 text-xs text-muted-foreground">{e.customerName}</span>
                  ) : null}
                  <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-xs", meta.chip)}>
                    {isRealEvent && e.eventKind ? capitalize(e.eventKind) : meta.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
