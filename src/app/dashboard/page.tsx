import Link from "next/link";
import type { ReactNode } from "react";
import { RiAlertLine, RiArrowRightLine, RiCheckboxCircleLine, RiShoppingCartLine, RiSparkling2Line, RiStickyNoteLine, RiTimeLine, RiUserAddLine } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { getDashboard, type DashCustomer, type DashTask, type DashOrder, type DashAbandoned } from "@/lib/crm/dashboard";
import { getProjectPreferences } from "@/lib/crm/project-preferences";
import { storeCurrency } from "@/lib/analytics/queries";
import { taskTypeLabel, noteTypeLabel } from "@/lib/crm/constants";
import { htmlToText } from "@/lib/html";
import { greeting } from "@/lib/ui/greeting";
import { Answer, CountStrip } from "@/components/briefing/primitives";
import { getWorklist } from "@/lib/crm/worklist";
import { worklistHeadline, worklistSupport } from "@/lib/crm/worklist-rank";
import { WorklistRows } from "@/components/dashboard/worklist";
import { DataAge } from "@/components/data-age";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { DailyPlanCard } from "@/components/dashboard/daily-plan-card";
import { SyncAlertsPanel } from "@/components/dashboard/sync-alerts-panel";
import { DraggableWidgetList } from "@/components/dashboard/draggable-widget-list";
import { CalendarWidget } from "@/components/dashboard/calendar-widget";
import { CollapsibleSection } from "@/components/dashboard/collapsible-section";
import { formatCurrency, formatDate, formatRelative } from "@/lib/format";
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
        <h3 className="font-heading text-sm font-semibold leading-snug text-foreground">{title}</h3>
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
const TITLE_LINK = "truncate text-sm font-semibold text-foreground transition-colors hover:text-primary hover:underline";
const META = "mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground";
const AMOUNT = "shrink-0 text-sm font-semibold tabular-nums text-foreground";

function TaskRow({ t, status }: { t: DashTask; status: "overdue" | "today" | "upcoming" }) {
  const isOverdue = status === "overdue";
  const statusColor = isOverdue
    ? "text-rose-700 dark:text-rose-400 font-semibold"
    : status === "today"
      ? "font-medium text-foreground"
      : "text-muted-foreground";
  const StatusIcon = isOverdue ? RiAlertLine : RiTimeLine;

  return (
    <div className="group flex items-start gap-3 rounded-md px-3 py-2.5 transition-colors hover:bg-muted/40">
      <span className={`mt-1 size-2 shrink-0 rounded-full ${PRIORITY_DOT[t.priority] ?? "bg-slate-500"}`} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-foreground">{t.title}</div>
        <div className={META}>
          <Badge variant="secondary" className="text-[11px] font-medium">{taskTypeLabel(t.type)}</Badge>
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

function CustomerRow({ c, currency }: { c: DashCustomer; currency: string }) {
  return (
    <div className={ROW}>
      <div className="min-w-0">
        <Link href={custHref(c.customerKey)} className={TITLE_LINK}>
          {c.name}
        </Link>
        <div className={META}>
          {c.lifecycleStage ? <Badge className={lifecycleBadgeClass(c.lifecycleStage)}>{c.lifecycleStage}</Badge> : null}
          {c.reorderStatus && c.reorderStatus !== "unknown" ? (
            <Badge className={reorderBadgeClass(c.reorderStatus)}>{REORDER_LABELS[c.reorderStatus] ?? c.reorderStatus}</Badge>
          ) : null}
          {c.predictedNextOrderAt ? <span className="font-medium text-foreground">next ~{formatDate(c.predictedNextOrderAt)}</span> : null}
        </div>
      </div>
      <span className={AMOUNT}>{formatCurrency(c.totalSpent, currency)}</span>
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
          <Badge variant="secondary" className="text-[11px]">{o.status ?? "—"}</Badge>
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
          <Badge variant="secondary" className="text-[11px]">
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
        <RiCheckboxCircleLine className="size-5 shrink-0" /> {children}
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
      className="mt-2 flex items-center gap-1 px-3 text-[13px] font-semibold text-primary transition-colors hover:underline"
    >
      Showing {shown} of {total} — view all <RiArrowRightLine className="size-3.5" />
    </Link>
  );
}

export default async function DashboardPage() {
  const user = await requirePageUser();
  const seeAll = user.role === "admin" || user.role === "manager";
  const [data, currency, prefs, work] = await Promise.all([
    getDashboard(user?.id ?? 0, seeAll),
    storeCurrency(),
    getProjectPreferences(),
    getWorklist(user?.id ?? 0, seeAll),
  ]);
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

  const gbp = (pence: number) =>
    (pence / 100).toLocaleString("en-GB", { style: "currency", currency: "GBP", maximumFractionDigits: 0 });

  // The page renders the top of the list and says what it is holding back,
  // rather than pushing forty rows at someone who will work through six.
  const SHOWN = 8;
  const shown = work.rows.slice(0, SHOWN);
  const heldBack = Math.max(0, work.rows.filter((r) => !r.done).length - shown.filter((r) => !r.done).length);

  return (
    <div className="mx-auto max-w-[1600px] pb-10">
      <div className="mb-5">
        <h1 className="font-heading text-xl font-semibold tracking-tight sm:text-2xl">{hello}</h1>
        {/* "Accounts to chase" is reorder_status, which is rebuilt nightly. A rep
            chasing a week-old list needs to know that before they pick up the
            phone — the outage's first visible symptom was exactly this, someone
            shown as overdue who had ordered the day before. */}
        <DataAge className="mt-1" />
      </div>

      {/* The page opens with what today asks of you, composed from the counts
          below rather than written once and left to go stale. */}
      <Answer
        eyebrow={`Your day · ${scopeLabel}`}
        lead={worklistHeadline(work.rows, gbp)}
        support={worklistSupport(work.rows, gbp)}
      />

      <div className="space-y-6">
      <SyncAlertsPanel
        tasksCompleted={counts.completedToday}
        tasksTotal={totalDailyTasks}
        overdueCount={overdueTasks.length}
        dueTodayCount={todayTasks.length}
      />

      <DailyPlanCard />

      {/* Ranked by what is at stake, not by how many rows sit in each queue.
          A queue with nothing in it is dropped rather than shown reading zero. */}
      {/* One ordered list across every source of work, ranked by the money that
          moves if you act. The figure on each row is why it sits where it does. */}
      {shown.length > 0 ? (
        <section className="flex flex-col gap-2.5">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-[15px] font-black tracking-[-0.01em] text-foreground">Your list</h2>
            <span className="text-[12.5px] text-muted-foreground">sorted by value at stake</span>
          </div>
          <WorklistRows rows={shown} />
          {heldBack > 0 ? (
            <p className="text-[12px] text-muted-foreground">
              {heldBack} more lower-value {heldBack === 1 ? "item" : "items"} below the fold.
            </p>
          ) : null}
        </section>
      ) : null}

      <CountStrip
        cols={4}
        cells={[
          { key: "customers", label: "My customers", value: counts.myCustomers, hint: scopeLabel, href: "/contacts" },
          { key: "overdue", label: "Overdue", value: work.counts.overdue, tone: work.counts.overdue > 0 ? "risk" : "neutral", hint: "past their due date", href: "/calendar" },
          { key: "replies", label: "Replies waiting", value: work.counts.replies, tone: work.counts.replies > 0 ? "warn" : "neutral", hint: work.oldestReplyHours != null ? `oldest ${Math.floor(work.oldestReplyHours)} h` : "nothing waiting", href: "/inbox" },
          { key: "reorder", label: "Reorders due", value: work.counts.reorders, tone: work.counts.reorders > 0 ? "warn" : "neutral", hint: work.reorderPence > 0 ? `${gbp(work.reorderPence)} typical` : "inside the predicted window", href: "/contacts?reorder=overdue" },
          { key: "done", label: "Done today", value: `${work.counts.doneToday} of ${work.counts.doneToday + work.rows.filter((r) => !r.done).length}`, tone: "ok", hint: "cleared so far", href: "/calendar" },
        ]}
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
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-400">
                      <RiAlertLine className="size-3.5" /> Overdue ({counts.overdueTasks})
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
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      <RiTimeLine className="size-3.5" /> Due today ({counts.todayTasks})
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
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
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

        <Widget title={`Due to reorder — ${scopeLabel}`} subtitle="High-intent customers close to their predicted reorder window.">
          {dueReorder.length === 0 ? (
            <EmptyState>No customers due to reorder.</EmptyState>
          ) : (
            <>
              <div className="flex flex-col">
                {dueReorder.map((c) => (
                  <CustomerRow key={c.customerKey} c={c} currency={currency} />
                ))}
              </div>
              <MoreLink shown={dueReorder.length} total={counts.dueReorder} />
            </>
          )}
        </Widget>

        <Widget title={`At-risk & lapsed VIPs — ${scopeLabel}`} subtitle="High-value accounts that are at-risk, lapsed or churned — protect these relationships before they drift for good.">
          {atRiskVips.length === 0 ? (
            <EmptyState tone="good">No at-risk VIPs.</EmptyState>
          ) : (
            <>
              <div className="flex flex-col">
                {atRiskVips.map((c) => (
                  <CustomerRow key={c.customerKey} c={c} currency={currency} />
                ))}
              </div>
              <MoreLink shown={atRiskVips.length} total={counts.atRisk} />
            </>
          )}
        </Widget>

        <Widget
          title={
            <span className="flex items-center gap-2">
              <RiUserAddLine className="size-4 text-muted-foreground" /> Unassigned high-value — claim these
            </span>
          }
          subtitle="Important accounts without an owner, surfaced for fast coverage."
        >
          {unassigned.length === 0 ? (
            <EmptyState tone="good">Every high-value account has an owner.</EmptyState>
          ) : (
            <div className="flex flex-col">
              {unassigned.map((c) => (
                <CustomerRow key={c.customerKey} c={c} currency={currency} />
              ))}
            </div>
          )}
        </Widget>

        <Widget
          title={
            <span className="flex items-center gap-2">
              <RiShoppingCartLine className="size-4 text-muted-foreground" /> Browsed, no order — {scopeLabel}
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

        <CalendarWidget weekStartsOn={prefs.weekStartsOn} workingDays={prefs.workingDays} />
      </DraggableWidgetList>

      {/* Secondary information in collapsible sections to reduce visual clutter */}
      <CollapsibleSection title={<span className="flex items-center gap-2"><RiSparkling2Line className="size-4" /> New customers — last 14 days</span>}>
        <Card>
          <CardContent className="px-2">
            {newCustomers.length === 0 ? (
              <EmptyState>No new customers in the last 14 days.</EmptyState>
            ) : (
              <div className="flex flex-col">
                {newCustomers.map((c) => (
                  <CustomerRow key={c.customerKey} c={c} currency={currency} />
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </CollapsibleSection>

      <CollapsibleSection title={<span className="flex items-center gap-2"><RiShoppingCartLine className="size-4" /> Latest orders</span>}>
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

      <CollapsibleSection
        title={<span className="flex items-center gap-2"><RiStickyNoteLine className="size-4" /> Recent team notes</span>}
        defaultOpen
      >
        <Card>
          <CardContent>
            {recentNotes.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No notes yet — use the note button in the top bar to jot the first one.
              </p>
            ) : (
              <div className="flex flex-col divide-y divide-border/50">
                {recentNotes.map((n) => (
                  <div key={n.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      <Badge variant="secondary" className="text-[11px]">{noteTypeLabel(n.type)}</Badge>
                      <span className="font-semibold text-foreground">{n.authorName ?? "—"}</span>
                      on
                      <Link href={custHref(n.customerKey)} className="font-semibold text-foreground transition-colors hover:text-primary hover:underline">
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
    </div>
  );
}
