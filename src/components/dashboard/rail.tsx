import Link from "next/link";
import { RailCard } from "@/components/briefing/notices";
import { CALENDAR_KIND_META } from "@/lib/calendar/calendar-meta";
import type { CalendarEvent } from "@/lib/calendar/calendar-meta";
import type { WeekScore } from "@/lib/crm/my-day-rail";
import { cn } from "@/lib/utils";
import { appLocale, appTimeZone } from "@/lib/format";

/**
 * The My Day right rail: today's schedule and the running score for the week.
 *
 * Both are read-only context beside the worklist, which is why they live in a
 * rail and not in the list — nothing here is something to DO, it is what the
 * doing sits inside. Server components: the data arrives with the page.
 */

// Built per call, not at import: the zone is a per-request default.
const clock = () => new Intl.DateTimeFormat(appLocale(), {
  timeZone: appTimeZone(),
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "10:30" for a timed event; "all day" for one that sits on the day itself. */
function when(e: CalendarEvent): string {
  const t = clock().format(new Date(e.date));
  return t === "00:00" ? "all day" : t;
}

/** The second line under a schedule entry: who it is with, or what kind it is. */
function sub(e: CalendarEvent): string | null {
  if (e.customerName) return e.customerName;
  if (e.eventKind) return e.eventKind;
  if (e.count && e.count > 1) return `${e.count} recipients`;
  return null;
}

export function TodaySchedule({ events }: { events: CalendarEvent[] }) {
  return (
    <RailCard
      eyebrow="Today's schedule"
      meta={
        <Link href="/calendar" className="text-xs font-medium text-foreground hover:underline">
          Calendar →
        </Link>
      }
    >
      {events.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing scheduled. The list on the left is the whole day.</p>
      ) : (
        <ol className="flex flex-col gap-2.5">
          {events.map((e) => (
            <li key={e.id} className="flex gap-3">
              <span className="w-[42px] shrink-0 pt-px text-12 tabular-nums text-muted-foreground">{when(e)}</span>
              <span className={cn("w-[2px] shrink-0 self-stretch rounded-full", CALENDAR_KIND_META[e.kind]?.dot ?? "bg-muted-foreground/40")} aria-hidden />
              <span className="min-w-0">
                <Link href={e.href} className="block truncate text-sm font-medium text-foreground hover:underline">
                  {e.title}
                </Link>
                {sub(e) ? <span className="block truncate text-12 text-muted-foreground">{sub(e)}</span> : null}
              </span>
            </li>
          ))}
        </ol>
      )}
    </RailCard>
  );
}

/**
 * Four figures for the week so far. Each carries its basis in the caption,
 * because a bare "£6,240" invites the question this rail exists to answer
 * first: influenced by what, counted how (ADR 0011).
 */
export function WeekScore({
  score,
  money,
  storeOn = true,
}: {
  score: WeekScore;
  money: (pence: number) => string;
  /** Revenue influenced counts store orders, so it goes with the store. */
  storeOn?: boolean;
}) {
  const all: { key: string; label: string; value: string; note?: string }[] = [
    {
      key: "revenue",
      label: "Revenue influenced",
      value: money(score.attributedPence),
      note: `${score.attributedOrders} ${score.attributedOrders === 1 ? "order" : "orders"} after a CRM click`,
    },
    {
      key: "reply",
      label: "Avg reply time",
      value: score.avgReplyHours == null ? "—" : score.avgReplyHours < 1 ? `${Math.round(score.avgReplyHours * 60)} min` : `${score.avgReplyHours.toFixed(1)} h`,
      note: score.repliesMeasured > 0 ? `over ${score.repliesMeasured} ${score.repliesMeasured === 1 ? "reply" : "replies"}` : "no replies yet this week",
    },
    {
      key: "tasks",
      label: "Tasks cleared",
      value: `${score.tasksCleared} of ${score.tasksDueThisWeek}`,
      note: "due this week, including those already done",
    },
  ];
  const rows = storeOn ? all : all.filter((r) => r.key !== "revenue");
  return (
    <RailCard eyebrow="This week" meta={<span className="text-xs text-muted-foreground">since {score.weekStartLabel}</span>}>
      <dl className="flex flex-col gap-2.5">
        {rows.map((r) => (
          <div key={r.key} className="flex items-baseline justify-between gap-3">
            <dt className="text-sm text-label">
              {r.label}
              {r.note ? <span className="block text-xs text-muted-foreground">{r.note}</span> : null}
            </dt>
            <dd className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{r.value}</dd>
          </div>
        ))}
      </dl>
    </RailCard>
  );
}
