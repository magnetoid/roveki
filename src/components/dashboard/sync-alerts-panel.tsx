"use client";

import Link from "next/link";
import { RiCheckboxCircleLine, RiErrorWarningLine, RiTargetLine, RiInboxLine, RiTeamLine, RiTimeLine } from "@/lib/icons/remix-shim";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";

export function SyncAlertsPanel({
  tasksCompleted,
  tasksTotal,
  overdueCount,
  dueTodayCount,
}: {
  tasksCompleted: number;
  tasksTotal: number;
  overdueCount: number;
  dueTodayCount: number;
}) {
  const progress = tasksTotal === 0 ? 100 : Math.round((tasksCompleted / tasksTotal) * 100);
  const healthy = overdueCount === 0;

  return (
    <Card className="animate-rise">
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold">
          <RiTargetLine className="size-4 text-muted-foreground" /> Daily Focus
        </CardTitle>
        <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
          <span className={`size-2 rounded-full ${healthy ? "bg-emerald-500" : "bg-amber-500"}`} />
          Live dashboard snapshot
        </span>
      </CardHeader>
      <CardContent>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium text-foreground">Priority task progress</span>
              <span className="font-semibold tabular-nums text-foreground">{progress}%</span>
            </div>
            <Progress value={progress} className="h-2" />
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>{tasksCompleted} of {tasksTotal} completed today</span>
              {progress < 50 ? (
                <span className="flex items-center gap-1 text-amber-700 dark:text-amber-400">
                  <RiErrorWarningLine className="size-3" /> Low progress
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-card px-2.5 py-1 text-xs text-muted-foreground">
                <RiTimeLine className="size-3.5" /> {dueTodayCount} due today
              </span>
              {overdueCount > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/25 bg-rose-500/10 px-2.5 py-1 text-xs text-rose-700 dark:text-rose-400">
                  <RiErrorWarningLine className="size-3.5" /> {overdueCount} overdue
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                  <RiCheckboxCircleLine className="size-3.5" /> No overdue work
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-col justify-center space-y-3">
            {overdueCount > 0 ? (
              <p className="flex items-center gap-2 text-sm font-medium text-rose-700 dark:text-rose-400">
                <RiErrorWarningLine className="size-4 shrink-0" />
                <span>You have {overdueCount} overdue {overdueCount === 1 ? "task" : "tasks"} to resolve first.</span>
              </p>
            ) : (
              <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-400">
                <RiCheckboxCircleLine className="size-4 shrink-0" />
                <span>Schedule is clear. Great job!</span>
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" className="min-h-10" render={<Link href="/contacts" />}>
                <RiTeamLine className="size-3.5" /> Customers
              </Button>
              <Button size="sm" variant="outline" className="min-h-10" render={<Link href="/inbox" />}>
                <RiInboxLine className="size-3.5" /> Inbox
              </Button>
              <Button size="sm" variant="outline" className="min-h-10" render={<Link href="/contacts" />}>
                Review queues
              </Button>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
