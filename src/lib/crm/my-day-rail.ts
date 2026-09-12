import { getClient } from "@/db";
import { getCalendarEvents } from "@/lib/calendar/calendar";
import type { CalendarEvent } from "@/lib/calendar/calendar-meta";
import { londonDayAfter, londonDayStart, londonToday } from "@/lib/crm/time-sql";
import { attributionSince } from "@/lib/messaging/attribution";
import { appLocale, appTimeZone } from "@/lib/format";

/**
 * The My Day rail's two data legs: what is on today's calendar, and how the
 * week is going so far. Both are computed here, in SQL, on request (ADR 0016:
 * the page narrates figures it can point at; ADR 0024: aggregation is raw SQL).
 *
 * "This week" starts on Monday 00:00 London, because that is the week a UK
 * sales team works in — not the ISO week in the server's timezone, which on a
 * UTC host is an hour out for half the year.
 */

export interface WeekScore {
  /** ISO date of the Monday this week started on. */
  weekStart: string;
  /** "Mon 8 Sep" — for the caption. */
  weekStartLabel: string;
  /** Revenue on orders placed this week after a CRM click, in pence. */
  attributedPence: number;
  attributedOrders: number;
  /** Mean hours between a customer's message and the reply to it, over replies
   *  sent this week. Null when nothing has been replied to yet. */
  avgReplyHours: number | null;
  repliesMeasured: number;
  /** Tasks finished this week, and the whole set they are part of: everything
   *  due inside the week, done or not. */
  tasksCleared: number;
  tasksDueThisWeek: number;
}

/** Monday 00:00 London of the week containing `now`. */
export function londonWeekStart(now: Date = new Date()): Date {
  const today = londonToday(now); // yyyy-MM-dd in London
  const dow = new Intl.DateTimeFormat(appLocale(), { timeZone: appTimeZone(), weekday: "short" }).format(now);
  const back = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }[dow] ?? 0;
  const [y, m, d] = today.split("-").map(Number);
  const monday = new Date(Date.UTC(y, m - 1, d - back));
  return londonDayStart(monday.toISOString().slice(0, 10)) ?? monday;
}

export async function getTodaySchedule(userId: number, isAdmin: boolean): Promise<CalendarEvent[]> {
  const today = londonToday();
  const from = londonDayStart(today);
  const to = londonDayAfter(today);
  if (!from || !to) return [];
  const events = await getCalendarEvents({
    from,
    to,
    assignedUserId: userId,
    viewer: { userId, isAdmin },
  });
  // The rail is a schedule, so timed things first and in time order; tasks
  // due "today" with no time sit at midnight and would otherwise lead.
  return events
    .filter((e) => e.kind !== "task")
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 6);
}

export async function getWeekScore(userId: number, seeAll: boolean): Promise<WeekScore> {
  const c = getClient();
  const start = londonWeekStart();
  const end = new Date(start.getTime() + 7 * 86_400_000);
  const startIso = start.toISOString();
  const endIso = end.toISOString();
  const scope = seeAll ? "" : " AND t.assigned_user_id = $3";
  const params: unknown[] = [startIso, endIso];
  if (!seeAll) params.push(userId);

  const [attr, reply, tasks] = await Promise.all([
    attributionSince(start),
    // A reply is an outbound message with an inbound one before it on the same
    // customer and channel; its wait is the gap to the latest such inbound.
    // Only replies SENT this week count, so the figure moves with the week.
    c.query<{ n: number; avg_hours: string | null }>(
      `SELECT count(*)::int AS n,
              avg(extract(epoch FROM (o.created_at - i.created_at)) / 3600)::text AS avg_hours
         FROM messages o
         JOIN LATERAL (
           SELECT i.created_at
             FROM messages i
            WHERE i.customer_key = o.customer_key
              AND i.channel = o.channel
              AND i.direction = 'in'
              AND i.created_at < o.created_at
            ORDER BY i.created_at DESC
            LIMIT 1
         ) i ON true
        WHERE o.direction = 'out'
          AND o.customer_key IS NOT NULL
          AND o.created_at >= $1 AND o.created_at < $2`,
      [startIso, endIso],
    ),
    c.query<{ cleared: number; due: number }>(
      `SELECT count(*) FILTER (WHERE t.status IN ('done','completed')
                                 AND t.completed_at >= $1 AND t.completed_at < $2)::int AS cleared,
              count(*) FILTER (WHERE (t.status IN ('done','completed')
                                        AND t.completed_at >= $1 AND t.completed_at < $2)
                                  OR (t.status = 'open' AND t.due_at >= $1 AND t.due_at < $2))::int AS due
         FROM tasks t
        WHERE true${scope}`,
      params,
    ),
  ]);

  const avg = reply.rows[0]?.avg_hours;
  return {
    weekStart: start.toISOString().slice(0, 10),
    weekStartLabel: new Intl.DateTimeFormat(appLocale(), { timeZone: appTimeZone(), weekday: "short", day: "numeric", month: "short" }).format(start),
    attributedPence: Math.round(Number(attr.revenue) * 100) || 0,
    attributedOrders: attr.orders,
    avgReplyHours: avg == null ? null : Number(avg),
    repliesMeasured: reply.rows[0]?.n ?? 0,
    tasksCleared: tasks.rows[0]?.cleared ?? 0,
    tasksDueThisWeek: tasks.rows[0]?.due ?? 0,
  };
}
