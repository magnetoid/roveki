import { startOfMonth, endOfMonth, startOfWeek, endOfWeek } from "date-fns";
import { PageHeader } from "@/components/page-header";
import { getCalendarEvents } from "@/lib/calendar/calendar";
import { listMyOpenTasks } from "@/lib/crm/dashboard";
import { getProjectPreferences } from "@/lib/crm/project-preferences";
import { requirePageUser } from "@/lib/session";
import { CalendarView } from "@/components/calendar/calendar-view";
import { TasksPanel } from "@/components/calendar/tasks-panel";

export const dynamic = "force-dynamic";

export default async function CalendarPage() {
  const now = new Date();
  const [{ weekStartsOn, workingDays }, me] = await Promise.all([getProjectPreferences(), requirePageUser()]);
  const from = startOfWeek(startOfMonth(now), { weekStartsOn });
  const to = endOfWeek(endOfMonth(now), { weekStartsOn });
  // Pass the viewer so the first paint already shows this user's own private
  // events (not just the shared company calendar) — the client refetch does too.
  const [events, tasks] = await Promise.all([
    getCalendarEvents({
      from,
      to,
      viewer: me ? { userId: me.id, isAdmin: me.role === "admin", role: me.role } : undefined,
    }),
    listMyOpenTasks(me.id, 50),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Calendar & tasks"
        description="The shared Derma company calendar plus your own events — meetings and calls, task due dates, note follow-ups, scheduled automation sends and deal close dates — with your open tasks alongside, ready to tick off."
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <CalendarView initialMonthIso={now.toISOString()} initialEvents={events} scope="all" weekStartsOn={weekStartsOn} workingDays={workingDays} />
        <aside className="min-w-0">
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">My open tasks</h2>
          <TasksPanel tasks={tasks} />
        </aside>
      </div>
    </div>
  );
}
