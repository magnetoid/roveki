import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRightIcon, CircleCheckIcon, ClockIcon, ShoppingCartIcon, SparklesIcon, StickyNoteIcon, TriangleAlertIcon, UserPlusIcon } from "lucide-react";
import { requirePageUser } from "@/lib/session";
import { getDashboard, type DashCustomer, type DashTask, type DashOrder, type DashAbandoned } from "@/lib/crm/dashboard";
import { getProjectPreferences } from "@/lib/crm/project-preferences";
import { storeCurrency } from "@/lib/analytics/queries";
import { taskTypeLabel, noteTypeLabel } from "@/lib/crm/constants";
import { htmlToText } from "@/lib/html";
import { greeting } from "@/lib/ui/greeting";
import { CountStrip } from "@/components/briefing/primitives";
import { ChipRow } from "@/components/briefing/chips";
import { getWorklist } from "@/lib/crm/worklist";
import type { Tone } from "@/components/briefing/tone";
import { isStoreOn } from "@/lib/plugins";
import { worklistHeadline, worklistSupport } from "@/lib/crm/worklist-rank";
import { WorklistRows } from "@/components/dashboard/worklist";
import { TodaySchedule, WeekScore } from "@/components/dashboard/rail";
import { getTodaySchedule, getWeekScore } from "@/lib/crm/my-day-rail";
import type { WorkKind } from "@/lib/crm/worklist";
import { DataAge } from "@/components/data-age";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { DailyPlanCard } from "@/components/dashboard/daily-plan-card";
import { SyncAlertsPanel } from "@/components/dashboard/sync-alerts-panel";
import { DraggableWidgetList } from "@/components/dashboard/draggable-widget-list";
import { CalendarWidget } from "@/components/dashboard/calendar-widget";
import { CollapsibleSection } from "@/components/dashboard/collapsible-section";
import { appLocale, appTimeZone, formatCurrency, formatDate, formatRelative } from "@/lib/format";
import { REORDER_LABELS, lifecycleBadgeClass, reorderBadgeClass } from "@/lib/ui/labels";

export const dynamic = "force-dynamic";

const PRIORITY_DOT: Record<string, string> = {
  high: "bg-rose-500",
  normal: "bg-blue-500",
  low: "bg-slate-400",
};


function custHref(key: string | null) {
  return key ? `/contacts/${encodeURIComponent(key)}` : "#";
}

/** Shared widget shell — gives every dashboard card a consistent header,
 *  padding and row rhythm (the draggable wrapper supplies the card chrome). */
function Widget({ title, subtitle, children }: { title: ReactNode; subtitle?: string; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border/60 px-4 pb-3 pt-4">
        <h3 className="font-heading text-sm font-medium leading-snug text-foreground">{title}</h3>
        {subtitle ? <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{subtitle}</p> : null}
      </div>
      <div className="flex-1 px-2 pb-3 pt-2">{children}</div>
    </div>
  );
}

/** A group of rows under a small coloured label (Overdue / Due today / …). */
function RowGroup({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1 px-3">{label}</div>
      <div className="flex flex-col">{children}</div>
    </div>
  );
}

const ROW = "group flex items-center justify-between gap-3 rounded-md px-3 py-2.5 transition-colors hover:bg-muted/40";
const TITLE_LINK = "truncate text-sm font-medium text-foreground transition-colors hover:text-primary hover:underline";
const META = "mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground";
const AMOUNT = "shrink-0 text-sm font-medium tabular-nums text-foreground";

function TaskRow({ t, status }: { t: DashTask; status: "overdue" | "today" | "upcoming" }) {
  const isOverdue = status === "overdue";
  const statusColor = isOverdue
    ? "text-rose-700 dark:text-rose-400 font-medium"
    : status === "today"
      ? "font-medium text-foreground"
      : "text-muted-foreground";
  const StatusIcon = isOverdue ? TriangleAlertIcon : ClockIcon;

  return (
    <div className="group flex items-start gap-3 rounded-md px-3 py-2.5 transition-colors hover:bg-muted/40">
      <span className={`mt-1 size-2 shrink-0 rounded-full ${PRIORITY_DOT[t.priority] ?? "bg-slate-500"}`} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-foreground">{t.title}</div>
        <div className={META}>
          <Badge variant="secondary" className="text-xs font-medium">{taskTypeLabel(t.type)}</Badge>
          {t.customerKey ? (
            <Link href={custHref(t.customerKey)} className="truncate transition-colors hover:text-primary hover:underline">
              {t.customerName}
            </Link>
          ) : null}
          {t.dueAt ? (
            <span className={`flex items-center gap-1 ${statusColor}`}>
              <StatusIcon className="size-3.5" />
              {isOverdue ? "Overdue " : "Due "}
              {formatRelative(t.dueAt)}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function CustomerRow({ c, currency, store }: { c: DashCustomer; currency: string; store: boolean }) {
  return (
    <div className={ROW}>
      <div className="min-w-0">
        <Link href={custHref(c.customerKey)} className={TITLE_LINK}>
          {c.name}
        </Link>
        <div className={META}>
          {store && c.lifecycleStage ? <Badge className={lifecycleBadgeClass(c.lifecycleStage)}>{c.lifecycleStage}</Badge> : null}
          {store && c.reorderStatus && c.reorderStatus !== "unknown" ? (
            <Badge className={reorderBadgeClass(c.reorderStatus)}>{REORDER_LABELS[c.reorderStatus] ?? c.reorderStatus}</Badge>
          ) : null}
          {store && c.predictedNextOrderAt ? <span className="font-medium text-foreground">next ~{formatDate(c.predictedNextOrderAt)}</span> : null}
        </div>
      </div>
      {store ? <span className={AMOUNT}>{formatCurrency(c.totalSpent, currency)}</span> : null}
    </div>
  );
}

function OrderRow({ o, currency }: { o: DashOrder; currency: string }) {
  return (
    <div className={ROW}>
      <div className="min-w-0">
        <Link href={custHref(o.customerKey)} className={TITLE_LINK}>
          {o.customerName}
        </Link>
        <div className={META}>
          <Badge variant="secondary" className="text-xs">{o.status ?? "—"}</Badge>
          <span className="font-medium">#{o.number ?? o.id}</span>
          {o.date ? <span>· {formatRelative(o.date)}</span> : null}
        </div>
      </div>
      <span className={AMOUNT}>{formatCurrency(o.total, currency)}</span>
    </div>
  );
}

function AbandonedRow({ a }: { a: DashAbandoned }) {
  return (
    <div className={ROW}>
      <div className="min-w-0">
        <Link href={custHref(a.customerKey)} className={TITLE_LINK}>
          {a.name}
        </Link>
        <div className={META}>
          <Badge variant="secondary" className="text-xs">
            {a.lastEventType === "add_to_cart" ? "Added to cart" : "Viewed product"}
          </Badge>
          {a.lastEventName ? <span className="truncate font-medium text-foreground">{a.lastEventName}</span> : null}
        </div>
      </div>
      {a.lastEventAt ? <span className="shrink-0 text-xs text-muted-foreground">{formatRelative(a.lastEventAt)}</span> : null}
    </div>
  );
}

function EmptyState({ tone = "muted", children }: { tone?: "muted" | "good"; children: ReactNode }) {
  if (tone === "good") {
    return (
      <p className="flex items-center gap-2 px-3 py-2 text-sm font-medium text-emerald-700 dark:text-emerald-400">
        <CircleCheckIcon className="size-5 shrink-0" /> {children}
      </p>
    );
  }
  return <p className="px-3 py-2 text-sm text-muted-foreground">{children}</p>;
}

function MoreLink({ shown, total }: { shown: number; total: number }) {
  if (total <= shown) return null;
  return (
    <Link
      href="/contacts"
      className="mt-2 flex items-center gap-1 px-3 text-sm font-medium text-primary transition-colors hover:underline"
    >
      Showing {shown} of {total} — view all <ArrowRightIcon className="size-3.5" />
    </Link>
  );
}

const ALL_KINDS: { key: WorkKind; label: string }[] = [
  { key: "reorder", label: "Reorders" },
  { key: "deal", label: "Deals" },
  { key: "reply", label: "Replies" },
  { key: "task", label: "Tasks" },
];

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; all?: string }>;
}) {
  // Currency first and alone: the worklist words its rows in it, so it cannot
  // sit in the same Promise.all as the call that needs it. It is a cached read.
  const [user, sp, currency, storeOn] = await Promise.all([requirePageUser(), searchParams, storeCurrency(), isStoreOn()]);
  // No online store, no reorders: that chip, count and widget go away with it.
  const KINDS = ALL_KINDS.filter((k) => storeOn || k.key !== "reorder");
  const seeAll = user.role === "admin" || user.role === "manager";
  const [data, prefs, work, schedule, week] = await Promise.all([
    getDashboard(user?.id ?? 0, seeAll),
    getProjectPreferences(),
    getWorklist(user?.id ?? 0, seeAll, currency),
    getTodaySchedule(user?.id ?? 0, user.role === "admin"),
    getWeekScore(user?.id ?? 0, seeAll),
  ]);
  const kind = KINDS.some((k) => k.key === sp.kind) ? (sp.kind as WorkKind) : null;
  const showAll = sp.all === "1";
  const { counts, scopeLabel, tasks, dueReorder, atRiskVips, unassigned, recentNotes, recentOrders, newCustomers, abandoned } = data;
  const overdueTasks = tasks.filter((t) => t.timing === "overdue");
  const todayTasks = tasks.filter((t) => t.timing === "today");
  const upcomingTasks = tasks.filter((t) => t.timing === "upcoming");
  // True totals from the count query — the task list itself is capped at 30 rows,
  // so deriving header counts from the fetched rows undercounts (esp. upcoming).
  const upcomingTotal = Math.max(0, counts.openTasks - counts.overdueTasks - counts.todayTasks);
  const totalDailyTasks = counts.overdueTasks + counts.todayTasks + counts.completedToday;

  const firstName = (user?.name ?? "").split(" ")[0] || "there";
  // A friendly, time-aware greeting that changes each visit — replaces the static
  // "My Day" title (the PAGE_HELP "?" entry is kept; /dashboard is in the intro's
  // HIDE_INTRO so this is the only on-page heading).
  const hello = greeting(firstName, new Date());

  // Whole units in the store's own currency: the worklist ranks by money, and
  // a euro store reading "£" would be wrong in the one place it matters most.
  const gbp = (pence: number) => formatCurrency(pence / 100, currency, 0);

  // The page renders the top of the list and says what it is holding back,
  // rather than pushing forty rows at someone who will work through six.
  // "Show all" and the kind chips both widen or narrow that, in the URL, so a
  // filtered view can be shared or returned to.
  const SHOWN = 8;
  const pool = kind ? work.rows.filter((r) => r.kind === kind) : work.rows;
  const shown = showAll ? pool : pool.slice(0, SHOWN);
  const heldBack = Math.max(0, pool.filter((r) => !r.done).length - shown.filter((r) => !r.done).length);
  const open = work.rows.filter((r) => !r.done);
  const kindHref = (k: WorkKind | null) => (k ? `/dashboard?kind=${k}` : "/dashboard");
  const today = new Intl.DateTimeFormat(appLocale(), { timeZone: appTimeZone(), weekday: "long", day: "numeric", month: "long" }).format(new Date());

  return (
    <div className="mx-auto max-w-[1600px] pb-10">
      {/* Identity line, then the day as one sentence with the money in it. The
          sentence is computed from the rows below (ADR 0016), so it can never
          promise work the list does not contain. */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="text-sm text-muted-foreground">
            {today} · {hello}
          </div>
          <h1 className="mt-1 font-heading text-xl font-semibold tracking-tight text-heading">
            {worklistHeadline(work.rows, gbp)}
          </h1>
          <p className="mt-1 max-w-[70ch] text-sm leading-[1.55] text-pretty text-label">{worklistSupport(work.rows, gbp)}</p>
          <DataAge className="mt-1.5" />
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Link
            href="#day-plan"
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            <SparklesIcon className="size-3.5" /> Plan my day
          </Link>
          {/* "Calendar", not the canvas's "+ Task": a task is created from the
              contact it belongs to, and no URL opens an empty one. A button that
              promises a form it cannot show is worse than one that says where it goes. */}
          <Link
            href="/calendar"
            className="inline-flex items-center rounded-lg border px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Calendar
          </Link>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* ------------------------------------------------------- the day --- */}
        <div className="flex min-w-0 flex-col gap-5">
          <CountStrip
            cols={storeOn ? 4 : 3}
            cells={[
              { key: "overdue", label: "Overdue", value: work.counts.overdue, tone: work.counts.overdue > 0 ? "risk" : "neutral", hint: "past their due date", href: "/calendar" },
              { key: "replies", label: "Replies waiting", value: work.counts.replies, tone: work.counts.replies > 0 ? "warn" : "neutral", hint: work.oldestReplyHours != null ? `oldest ${Math.floor(work.oldestReplyHours)} h` : "nothing waiting", href: "/inbox" },
              ...(storeOn ? [{ key: "reorder", label: "Reorders due", value: work.counts.reorders, tone: (work.counts.reorders > 0 ? "warn" : "neutral") as Tone, hint: work.reorderPence > 0 ? `${gbp(work.reorderPence)} typical` : "inside the predicted window", href: "/contacts?reorder=overdue" }] : []),
              { key: "done", label: "Done today", value: `${work.counts.doneToday} of ${work.counts.doneToday + open.length}`, tone: "ok", hint: "cleared so far", href: "/calendar" },
            ]}
          />

          <section className="flex flex-col gap-2.5">
            <ChipRow
              groups={[
                {
                  chips: [
                    { key: "all", label: "All", href: kindHref(null), count: open.length, active: kind == null },
                    ...KINDS.map((k) => ({
                      key: k.key,
                      label: k.label,
                      href: kindHref(k.key),
                      count: open.filter((r) => r.kind === k.key).length,
                      active: kind === k.key,
                    })),
                  ],
                },
              ]}
              trailing={<span className="text-12 text-muted-foreground">sorted by value at stake</span>}
            />

            {shown.length > 0 ? (
              <WorklistRows rows={shown} currency={currency} />
            ) : (
              <div className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                {kind ? "Nothing of that kind is waiting on you." : "Nothing is waiting on you. Enjoy it."}
              </div>
            )}

            {heldBack > 0 || showAll ? (
              <div className="flex items-center justify-between gap-3 text-12 text-muted-foreground">
                <span>
                  {showAll
                    ? "Showing everything."
                    : `${heldBack} more lower-value ${heldBack === 1 ? "item" : "items"} below the fold.`}
                </span>
                <Link
                  href={showAll ? kindHref(kind) : `${kindHref(kind)}${kind ? "&" : "?"}all=1`}
                  className="font-medium text-foreground hover:underline"
                >
                  {showAll ? "Show the top eight" : "Show all →"}
                </Link>
              </div>
            ) : null}
          </section>
        </div>

        {/* --------------------------------------------------------- rail --- */}
        <aside className="flex flex-col gap-4">
          <TodaySchedule events={schedule} />
          <DailyPlanCard />
          <WeekScore score={week} money={gbp} storeOn={storeOn} />
        </aside>
      </div>

      {/* Everything the old page showed, one level down: the panels that
          became rows in the list above, the calendar month, and the feeds.
          Kept rather than deleted — they are still the way to see a queue
          whole rather than its top three. */}
      <CollapsibleSection title="Everything else" >
      <div className="mt-2 space-y-6">
      <SyncAlertsPanel
        tasksCompleted={counts.completedToday}
        tasksTotal={totalDailyTasks}
        overdueCount={overdueTasks.length}
        dueTodayCount={todayTasks.length}
      />

      <DraggableWidgetList>
        <Widget title="My tasks" subtitle="Focus on overdue work first, then today’s commitments.">
          {tasks.length === 0 ? (
            <EmptyState tone="good">No open tasks. Schedule is clear!</EmptyState>
          ) : (
            <div className="space-y-4">
              {overdueTasks.length > 0 ? (
                <RowGroup
                  label={
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400">
                      <TriangleAlertIcon className="size-3.5" /> Overdue ({counts.overdueTasks})
                    </span>
                  }
                >
                  {overdueTasks.map((t) => (
                    <TaskRow key={t.id} t={t} status="overdue" />
                  ))}
                </RowGroup>
              ) : null}
              {todayTasks.length > 0 ? (
                <RowGroup
                  label={
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                      <ClockIcon className="size-3.5" /> Due today ({counts.todayTasks})
                    </span>
                  }
                >
                  {todayTasks.map((t) => (
                    <TaskRow key={t.id} t={t} status="today" />
                  ))}
                </RowGroup>
              ) : null}
              {upcomingTasks.length > 0 ? (
                <RowGroup
                  label={
                    <span className="text-xs font-semibold text-muted-foreground">
                      Upcoming ({upcomingTotal}){upcomingTasks.length < upcomingTotal ? ` · showing ${upcomingTasks.length}` : ""}
                    </span>
                  }
                >
                  {upcomingTasks.map((t) => (
                    <TaskRow key={t.id} t={t} status="upcoming" />
                  ))}
                </RowGroup>
              ) : null}
            </div>
          )}
        </Widget>

        {storeOn ? (
        <Widget title={`Due to reorder — ${scopeLabel}`} subtitle="High-intent customers close to their predicted reorder window.">
          {dueReorder.length === 0 ? (
            <EmptyState>No customers due to reorder.</EmptyState>
          ) : (
            <>
              <div className="flex flex-col">
                {dueReorder.map((c) => (
                  <CustomerRow key={c.customerKey} c={c} currency={currency} store={storeOn} />
                ))}
              </div>
              <MoreLink shown={dueReorder.length} total={counts.dueReorder} />
            </>
          )}
        </Widget>
        ) : null}

        {storeOn ? (
        <Widget title={`At-risk & lapsed VIPs — ${scopeLabel}`} subtitle="High-value accounts that are at-risk, lapsed or churned — protect these relationships before they drift for good.">
          {atRiskVips.length === 0 ? (
            <EmptyState tone="good">No at-risk VIPs.</EmptyState>
          ) : (
            <>
              <div className="flex flex-col">
                {atRiskVips.map((c) => (
                  <CustomerRow key={c.customerKey} c={c} currency={currency} store={storeOn} />
                ))}
              </div>
              <MoreLink shown={atRiskVips.length} total={counts.atRisk} />
            </>
          )}
        </Widget>
        ) : null}

        {storeOn ? (
        <Widget
          title={
            <span className="flex items-center gap-2">
              <UserPlusIcon className="size-4 text-muted-foreground" /> Unassigned high-value — claim these
            </span>
          }
          subtitle="Important accounts without an owner, surfaced for fast coverage."
        >
          {unassigned.length === 0 ? (
            <EmptyState tone="good">Every high-value account has an owner.</EmptyState>
          ) : (
            <div className="flex flex-col">
              {unassigned.map((c) => (
                <CustomerRow key={c.customerKey} c={c} currency={currency} store={storeOn} />
              ))}
            </div>
          )}
        </Widget>
        ) : null}

        {storeOn ? (
        <Widget
          title={
            <span className="flex items-center gap-2">
              <ShoppingCartIcon className="size-4 text-muted-foreground" /> Browsed, no order — {scopeLabel}
            </span>
          }
          subtitle="Recent cart adds and product views with no checkout since — warm outreach."
        >
          {abandoned.length === 0 ? (
            <EmptyState>No abandoned browsing in the last 14 days.</EmptyState>
          ) : (
            <div className="flex flex-col">
              {abandoned.map((a) => (
                <AbandonedRow key={`${a.customerKey}-${a.lastEventAt}`} a={a} />
              ))}
            </div>
          )}
        </Widget>
        ) : null}

        <CalendarWidget weekStartsOn={prefs.weekStartsOn} workingDays={prefs.workingDays} />
      </DraggableWidgetList>

      {/* Secondary information in collapsible sections to reduce visual clutter */}
      {storeOn ? (
      <CollapsibleSection title={<span className="flex items-center gap-2"><SparklesIcon className="size-4" /> New customers — last 14 days</span>}>
        <Card>
          <CardContent className="px-2">
            {newCustomers.length === 0 ? (
              <EmptyState>No new customers in the last 14 days.</EmptyState>
            ) : (
              <div className="flex flex-col">
                {newCustomers.map((c) => (
                  <CustomerRow key={c.customerKey} c={c} currency={currency} store={storeOn} />
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </CollapsibleSection>
      ) : null}

      {storeOn ? (
      <CollapsibleSection title={<span className="flex items-center gap-2"><ShoppingCartIcon className="size-4" /> Latest orders</span>}>
        <Card>
          <CardContent className="px-2">
            {recentOrders.length === 0 ? (
              <EmptyState>No orders yet.</EmptyState>
            ) : (
              <div className="flex flex-col">
                {recentOrders.map((o) => (
                  <OrderRow key={o.id} o={o} currency={currency} />
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </CollapsibleSection>
      ) : null}

      <CollapsibleSection
        title={<span className="flex items-center gap-2"><StickyNoteIcon className="size-4" /> Recent team notes</span>}
        defaultOpen
      >
        <Card>
          <CardContent>
            {recentNotes.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No notes yet — use the note button in the top bar to jot the first one.
              </p>
            ) : (
              <div className="flex flex-col divide-y divide-border/60">
                {recentNotes.map((n) => (
                  <div key={n.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      <Badge variant="secondary" className="text-xs">{noteTypeLabel(n.type)}</Badge>
                      <span className="font-medium text-foreground">{n.authorName ?? "—"}</span>
                      on
                      <Link href={custHref(n.customerKey)} className="font-medium text-foreground transition-colors hover:text-primary hover:underline">
                        {n.customerName}
                      </Link>
                      <span className="ml-auto font-medium">{formatRelative(n.createdAt)}</span>
                    </div>
                    {/* Notes are stored as rich HTML (rendered with <RichText> elsewhere);
                        this compact preview flattens the markup to clean text so the raw
                        tags don't leak through (feedback #21). */}
                    <p className="mt-1.5 line-clamp-3 break-words text-sm text-foreground">{htmlToText(n.body)}</p>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </CollapsibleSection>
      </div>
      </CollapsibleSection>
    </div>
  );
}
