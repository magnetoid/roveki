/** Super-Admin usage analytics: app-wide activity derived from the append-only
 * `audit_log` (who did what, when — §19). Read-only aggregations for the admin
 * start page: a daily activity trend, active-user counts, per-user activity and
 * headline app stats. All windows are computed in Europe/London (the one clock
 * the rest of analytics uses). Best-effort: any failure returns a safe empty
 * overview so the admin dashboard never 500s on a stats query. */
import { getClient } from "@/db";

export interface UsagePoint {
  /** Chart label, "Mon DD". */
  x: string;
  /**
   * The same London day as "YYYY-MM-DD". `x` is for the axis and cannot be
   * reasoned about — the usage narration needs to know which points are
   * weekends, and parsing "Aug 09" back into a date would be re-deriving what
   * the query already knew.
   */
  iso: string;
  y: number;
}

export interface UserUsage {
  userId: number | null;
  name: string | null;
  email: string | null;
  role: string | null;
  events7d: number;
  events30d: number;
  lastActive: string | null;
}

export interface UsageOverview {
  /** Events per London day over the last 30 days. */
  daily: UsagePoint[];
  activeToday: number;
  active7d: number;
  active30d: number;
  totalEvents7d: number;
  totalEvents30d: number;
  logins7d: number;
  /** Most frequent actions in the last 30 days (system rows excluded). */
  topActions: { action: string; count: number }[];
  /** Per active user, ordered by 30-day activity. */
  perUser: UserUsage[];
}

const EMPTY: UsageOverview = {
  daily: [],
  activeToday: 0,
  active7d: 0,
  active30d: 0,
  totalEvents7d: 0,
  totalEvents30d: 0,
  logins7d: 0,
  topActions: [],
  perUser: [],
};

const n = (v: unknown) => Number(v ?? 0);

export async function getUsageOverview(): Promise<UsageOverview> {
  const c = getClient();
  try {
    const daily = (
      await c.query(
        `select to_char(date_trunc('day', created_at at time zone 'Europe/London'), 'Mon DD') x,
                to_char(date_trunc('day', created_at at time zone 'Europe/London'), 'YYYY-MM-DD') iso,
                count(*)::int y
           from audit_log
          where created_at > now() - interval '30 days'
          group by date_trunc('day', created_at at time zone 'Europe/London')
          order by date_trunc('day', created_at at time zone 'Europe/London')`,
        [],
      )
    ).rows;

    // London calendar-day midnight as a timestamptz, for the "active today" bucket.
    const totals = (
      await c.query(
        `with london_midnight as (
           select (date_trunc('day', now() at time zone 'Europe/London') at time zone 'Europe/London') as t
         )
         select
           count(distinct user_id) filter (where created_at >= (select t from london_midnight))::int active_today,
           count(distinct user_id) filter (where created_at > now() - interval '7 days')::int active_7d,
           count(distinct user_id) filter (where created_at > now() - interval '30 days')::int active_30d,
           count(*) filter (where created_at > now() - interval '7 days')::int events_7d,
           count(*) filter (where created_at > now() - interval '30 days')::int events_30d,
           count(*) filter (where action = 'auth.login' and created_at > now() - interval '7 days')::int logins_7d
         from audit_log`,
        [],
      )
    ).rows[0] as Record<string, unknown> | undefined;

    const topActions = (
      await c.query(
        `select action, count(*)::int count
           from audit_log
          where created_at > now() - interval '30 days' and user_id is not null
          group by action order by count desc, action limit 8`,
        [],
      )
    ).rows;

    const perUser = (
      await c.query(
        `select u.id user_id, u.name, u.email, u.role,
                count(a.id) filter (where a.created_at > now() - interval '7 days')::int events_7d,
                count(a.id) filter (where a.created_at > now() - interval '30 days')::int events_30d,
                max(a.created_at) last_active
           from users u
           left join audit_log a on a.user_id = u.id
          where u.active = true
          group by u.id, u.name, u.email, u.role
          order by events_30d desc, u.id`,
        [],
      )
    ).rows;

    return {
      daily: daily.map((r) => ({ x: String(r.x), iso: String(r.iso), y: n(r.y) })),
      activeToday: n(totals?.active_today),
      active7d: n(totals?.active_7d),
      active30d: n(totals?.active_30d),
      totalEvents7d: n(totals?.events_7d),
      totalEvents30d: n(totals?.events_30d),
      logins7d: n(totals?.logins_7d),
      topActions: topActions.map((r) => ({ action: String(r.action), count: n(r.count) })),
      perUser: perUser.map((r) => ({
        userId: r.user_id != null ? Number(r.user_id) : null,
        name: (r.name as string | null) ?? null,
        email: (r.email as string | null) ?? null,
        role: (r.role as string | null) ?? null,
        events7d: n(r.events_7d),
        events30d: n(r.events_30d),
        lastActive: r.last_active ? new Date(r.last_active as string).toISOString() : null,
      })),
    };
  } catch {
    return EMPTY;
  }
}
