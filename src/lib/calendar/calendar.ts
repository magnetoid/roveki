/**
 * Unified calendar feed — aggregates the naturally-dated CRM entities into one
 * list of `CalendarEvent`s for a date window: open tasks (dueAt), note
 * follow-ups (followUpAt), scheduled automation steps (enrollment wakeAt,
 * grouped per automation/day) and open deals (expectedCloseAt). Read-only;
 * powers the /calendar page and the My Day mini-month.
 */
import { getClient } from "@/db";
import { listEventsBetween, type EventViewer } from "@/lib/crm/events";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled } from "@/lib/plugins";
// Re-exported so server call sites are unchanged. CLIENT components must import
// from ./calendar-meta directly — via this module they also get the DB layer.
export * from "./calendar-meta";
import type { CalendarEvent, CalendarViewFilter } from "./calendar-meta";

const fullName = `nullif(trim(coalesce(cm.first_name,'')||' '||coalesce(cm.last_name,'')),'')`;
const custHref = (k: string | null) => (k ? `/contacts/${encodeURIComponent(k)}` : "#");

export interface CalendarRange {
  from: Date;
  to: Date;
  /** When set, tasks are limited to this owner (used for the personal My Day widget). */
  assignedUserId?: number;
  /** Who is viewing — enforces calendar-event privacy (private = owner/admin only). */
  viewer?: EventViewer;
  /** Personal / Shared / Both filter (defaults to "both"). */
  view?: CalendarViewFilter;
}

export async function getCalendarEvents({
  from,
  to,
  assignedUserId,
  viewer,
  view = "both",
}: CalendarRange): Promise<CalendarEvent[]> {
  const c = getClient();
  const events: CalendarEvent[] = [];
  const meId = viewer?.userId;
  // "personal" needs a known viewer; without one it degrades to "both".
  const personal = view === "personal" && meId != null;
  const sharedOnly = view === "shared";
  // Tasks, follow-ups, deals and own events are personal legs — shown in Both and
  // Personal, hidden in Shared. Automation sends are a team signal — shown in Both
  // and Shared, hidden in Personal. Personal narrows the personal legs to the viewer.
  const showPersonalLegs = !sharedOnly;
  const showAutomation = view !== "personal";
  const scopeUser = personal ? meId : assignedUserId; // owner narrowing for tasks + events

  // 1) Open tasks with a due date (personal leg — hidden in the Shared view).
  if (showPersonalLegs) {
    const params: unknown[] = [from.toISOString(), to.toISOString()];
    let ownerClause = "";
    if (scopeUser != null) {
      params.push(scopeUser);
      ownerClause = ` and t.assigned_user_id = $${params.length}`;
    }
    const { rows } = await c.query<{ id: number; title: string; customer_key: string | null; name: string | null; due_at: string; priority: string }>(
      `select t.id, t.title, t.customer_key, ${fullName} as name, t.due_at, t.priority
         from tasks t
         left join customer_metrics cm on cm.customer_key = t.customer_key
        where t.status = 'open' and t.due_at >= $1 and t.due_at < $2${ownerClause}`,
      params,
    );
    for (const r of rows) {
      events.push({
        id: `task-${r.id}`,
        kind: "task",
        date: r.due_at,
        title: r.title,
        customerKey: r.customer_key,
        customerName: r.name ?? r.customer_key,
        href: custHref(r.customer_key),
        priority: r.priority,
      });
    }
  }

  // 2) Note follow-ups (personal leg — hidden in the Shared view). Respect note
  // privacy: a personal (private) note's follow-up is only shown to its author
  // (admins see all; no viewer → shared only).
  if (showPersonalLegs) {
    const params: unknown[] = [from.toISOString(), to.toISOString()];
    let privacy = "";
    if (!viewer) {
      privacy = " and n.is_private = false";
    } else if (!viewer.isAdmin) {
      params.push(viewer.userId);
      privacy = ` and (n.is_private = false or n.author_id = $${params.length})`;
    }
    // Personal view narrows to the viewer's own follow-ups.
    if (personal && meId != null) {
      params.push(meId);
      privacy += ` and n.author_id = $${params.length}`;
    }
    const { rows } = await c.query<{ id: number; customer_key: string; name: string | null; follow_up_at: string; body: string | null }>(
      `select n.id, n.customer_key, ${fullName} as name, n.follow_up_at, n.body
         from notes n
         left join customer_metrics cm on cm.customer_key = n.customer_key
        where n.follow_up_at >= $1 and n.follow_up_at < $2${privacy}`,
      params,
    );
    for (const r of rows) {
      const snippet = (r.body ?? "").replace(/<[^>]*>/g, "").trim().slice(0, 60);
      events.push({
        id: `followup-${r.id}`,
        kind: "follow_up",
        date: r.follow_up_at,
        title: snippet ? `Follow up: ${snippet}` : "Follow up",
        customerKey: r.customer_key,
        customerName: r.name ?? r.customer_key,
        href: custHref(r.customer_key),
      });
    }
  }

  // 3) Scheduled automation steps — grouped per automation per day to avoid clutter
  // (team signal — shown in Both and Shared, hidden in Personal).
  if (showAutomation) {
    const { rows } = await c.query<{ automation_id: number; name: string; d: string; n: number }>(
      `select a.id as automation_id, a.name, date_trunc('day', e.wake_at AT TIME ZONE 'Europe/London') as d, count(*)::int as n
         from automation_enrollments e
         join automations a on a.id = e.automation_id
        where e.status in ('enrolled','waiting') and e.wake_at >= $1 and e.wake_at < $2
        group by a.id, a.name, date_trunc('day', e.wake_at AT TIME ZONE 'Europe/London')`,
      [from.toISOString(), to.toISOString()],
    );
    for (const r of rows) {
      events.push({
        id: `automation-${r.automation_id}-${r.d}`,
        kind: "automation",
        date: r.d,
        title: r.n > 1 ? `${r.n}× ${r.name}` : r.name,
        customerKey: null,
        customerName: null,
        href: `/automation/${r.automation_id}`,
        count: r.n,
      });
    }
  }

  // 4) Open deals with an expected close date (personal leg — hidden in Shared;
  // narrowed to the viewer's own in Personal).
  //
  // Gated on the same two conditions the Deals pages use, and on nothing more.
  // A deal title routinely carries a customer or company name, and this leg had
  // no role check at all — so a `support` seat, which /pipeline and /deals/[id]
  // both refuse with AccessDenied, saw every open deal's title, customer and
  // close date on /calendar. It also ignored the Deals plugin switch, so the
  // titles kept flowing after an admin turned it off.
  //
  // NOT an ownership filter. `sales` already sees every deal on the board by
  // design (listBoardDeals has no where clause), so narrowing here would
  // contradict the page it links to. The rule is visibility of the pipeline at
  // all, not of individual deals.
  if (showPersonalLegs && atLeastRole(viewer?.role, "sales") && (await isPluginEnabled("deals"))) {
    const params: unknown[] = [from.toISOString(), to.toISOString()];
    let ownerClause = "";
    if (personal && meId != null) {
      params.push(meId);
      ownerClause = ` and (d.owner_id = $${params.length} or d.created_by = $${params.length})`;
    }
    const { rows } = await c.query<{ id: number; title: string; customer_key: string | null; name: string | null; expected_close_at: string }>(
      `select d.id, d.title, d.customer_key, ${fullName} as name, d.expected_close_at
         from deals d
         left join customer_metrics cm on cm.customer_key = d.customer_key
        where d.closed_at is null and d.expected_close_at >= $1 and d.expected_close_at < $2${ownerClause}`,
      params,
    );
    for (const r of rows) {
      events.push({
        id: `deal-${r.id}`,
        kind: "deal",
        date: r.expected_close_at,
        title: r.title,
        customerKey: r.customer_key,
        customerName: r.name ?? r.customer_key,
        href: r.customer_key ? custHref(r.customer_key) : "/pipeline",
      });
    }
  }

  // 5) Real calendar events (meetings/calls/visits) from calendar_events.
  {
    const rows = await listEventsBetween(from, to, { viewer, scopeToUser: scopeUser, onlyShared: sharedOnly });
    for (const r of rows) {
      events.push({
        id: `event-${r.id}`,
        kind: "event",
        date: r.startsAt.toISOString(),
        title: r.title,
        customerKey: r.customerKey,
        customerName: r.customerName,
        href: r.customerKey ? custHref(r.customerKey) : "/calendar",
        location: r.location,
        eventKind: r.kind,
        endsAt: r.endsAt ? r.endsAt.toISOString() : null,
        isPrivate: r.visibility === "private",
        notes: r.notes ?? null,
      });
    }
  }

  // Sort by instant, not string compare: raw-query legs may yield a Date (PGlite)
  // while the Drizzle leg yields an ISO string — new Date() normalizes both.
  events.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  return events;
}
