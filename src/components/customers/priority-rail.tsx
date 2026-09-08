"use client";

import { useState } from "react";
import Link from "next/link";
import {
  RiArrowDownSLine,
  RiArrowUpSLine,
  RiCalendarCheckLine,
  RiInboxLine,
  RiSparkling2Line,
  RiTimeLine,
  RiVipCrownLine,
} from "@/lib/icons/remix-shim";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { formatRelative } from "@/lib/format";
import { REORDER_LABELS, reorderBadgeClass } from "@/lib/ui/labels";

export interface PriorityRailData {
  nextAction: string | null;
  overdueTasks: number;
  todayTasks: number;
  openTasks: number;
  nextTask: { title: string; dueAt: string | null } | null;
  reorderStatus: string | null;
  reorderDays: number | null;
  healthStatus: string;
  isVip: boolean;
  lastContact: { label: string; ts: string } | null;
  customerKey: string;
}

const HEALTH_TONE: Record<string, string> = {
  VIP: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
  Healthy: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  "Needs attention": "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  "At risk": "bg-orange-500/10 text-orange-600 dark:text-orange-400",
  Churned: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
};

/** A compact, scannable priority card. */
function Cell({
  icon: Icon,
  label,
  tone,
  children,
}: {
  icon: typeof RiTimeLine;
  label: string;
  tone?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border bg-card/60 p-2.5">
      <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Icon className={cn("size-3.5", tone)} /> {label}
      </div>
      <div className="text-sm">{children}</div>
    </div>
  );
}

export function PriorityRail({ data }: { data: PriorityRailData }) {
  const [open, setOpen] = useState(true);
  const reorderAtRisk = data.reorderStatus === "overdue" || data.reorderStatus === "due_soon";

  return (
    <section className="mb-5 overflow-hidden rounded-xl border bg-gradient-to-br from-primary/[0.03] to-transparent shadow-sm">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm font-semibold transition-colors hover:bg-muted/30"
      >
        <RiSparkling2Line className="size-4 text-violet-500" /> Priority
        <span className="ml-auto flex items-center gap-2 text-xs font-normal text-muted-foreground">
          {data.overdueTasks > 0 ? (
            <Badge className="bg-rose-500/10 text-rose-600 dark:text-rose-400">{data.overdueTasks} overdue</Badge>
          ) : null}
          {reorderAtRisk ? <Badge className={reorderBadgeClass(data.reorderStatus!)}>{REORDER_LABELS[data.reorderStatus!] ?? data.reorderStatus}</Badge> : null}
          {open ? <RiArrowUpSLine className="size-4" /> : <RiArrowDownSLine className="size-4" />}
        </span>
      </button>

      {open ? (
        <div className="space-y-3 px-4 pb-4 animate-fade">
          {/* Next best action — the headline */}
          <div className="rounded-lg border border-violet-200 bg-violet-50/60 p-3 dark:border-violet-900/40 dark:bg-violet-950/20">
            <div className="mb-0.5 flex items-center gap-1.5 text-xs font-medium text-violet-700 dark:text-violet-300">
              <RiSparkling2Line className="size-3.5" /> Next best action
            </div>
            <p className="text-sm leading-relaxed">
              {data.nextAction || "No AI recommendation yet — run an AI summary to get a next best action."}
            </p>
          </div>

          {/* Priority cells */}
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <Cell icon={RiCalendarCheckLine} label="Tasks" tone="text-violet-500">
              {data.openTasks === 0 ? (
                <span className="text-muted-foreground">No open tasks</span>
              ) : (
                <span>
                  {data.overdueTasks > 0 ? <span className="font-semibold text-rose-600 dark:text-rose-400">{data.overdueTasks} overdue</span> : null}
                  {data.overdueTasks > 0 && data.todayTasks > 0 ? " · " : ""}
                  {data.todayTasks > 0 ? <span className="font-medium">{data.todayTasks} today</span> : null}
                  {data.overdueTasks === 0 && data.todayTasks === 0 ? <span>{data.openTasks} open</span> : null}
                  {data.nextTask ? <div className="truncate text-xs text-muted-foreground">Next: {data.nextTask.title}</div> : null}
                </span>
              )}
            </Cell>

            <Cell icon={RiTimeLine} label="Reorder" tone={reorderAtRisk ? "text-amber-500" : "text-muted-foreground"}>
              {data.reorderStatus && data.reorderStatus !== "unknown" ? (
                <span className="inline-flex flex-col gap-0.5">
                  <Badge className={reorderBadgeClass(data.reorderStatus)}>{REORDER_LABELS[data.reorderStatus] ?? data.reorderStatus}</Badge>
                  {data.reorderDays != null ? (
                    <span className="text-xs text-muted-foreground">
                      {data.reorderDays < 0 ? `${Math.abs(Math.round(data.reorderDays))}d overdue` : `due in ${Math.round(data.reorderDays)}d`}
                    </span>
                  ) : null}
                </span>
              ) : (
                <span className="text-muted-foreground">No prediction</span>
              )}
            </Cell>

            <Cell icon={RiVipCrownLine} label="Status" tone={data.isVip ? "text-violet-500" : "text-muted-foreground"}>
              <span className={cn("inline-block rounded-full px-2 py-0.5 text-xs font-medium", HEALTH_TONE[data.healthStatus] ?? "bg-muted text-muted-foreground")}>
                {data.healthStatus}
              </span>
            </Cell>

            <Cell icon={RiInboxLine} label="Last contact" tone="text-sky-500">
              {data.lastContact ? (
                <span>
                  {data.lastContact.label}
                  <div suppressHydrationWarning className="text-xs text-muted-foreground">{formatRelative(new Date(data.lastContact.ts))}</div>
                </span>
              ) : (
                <Link href="#send-message" className="text-muted-foreground hover:text-foreground hover:underline">
                  No recent contact — reach out
                </Link>
              )}
            </Cell>
          </div>
        </div>
      ) : null}
    </section>
  );
}
