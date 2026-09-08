"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { RiAddLine, RiCheckboxCircleLine, RiRouteLine, RiSearchLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { EmptyState } from "@/components/ui/empty-state";
import { TabGroup } from "@/components/tremor/tab-group";
import { NewAutomationDialog } from "@/components/automation/new-automation-dialog";
import { DeleteAutomationButton } from "@/components/automation/delete-automation-button";
import { triggerSummary, type AutomationTrigger, type AutomationStep } from "@/lib/automation/types";
import type { Automation } from "@/db/schema";

/** Lifetime sent/failed send-actions per automation id (from the actions log). */
export type AutomationSendStats = Record<number, { sent: number; failed: number }>;

type StatusFilter = "all" | "enabled" | "disabled" | "approval";

const STATUS_TABS: { key: StatusFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "enabled", label: "Enabled" },
  { key: "disabled", label: "Disabled" },
  { key: "approval", label: "Awaiting approval" },
];

function matchesStatus(a: Automation, status: StatusFilter): boolean {
  if (status === "enabled") return a.enabled;
  if (status === "disabled") return !a.enabled;
  if (status === "approval") return a.pendingCount > 0;
  return true;
}

export function AutomationsList({
  automations,
  pendingCount,
  stats,
}: {
  automations: Automation[];
  pendingCount: number;
  stats?: AutomationSendStats;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [newOpen, setNewOpen] = useState(false);

  // Filtering is derived at render from the two inputs — no effects involved.
  const q = query.trim().toLowerCase();
  const filtered = automations.filter(
    (a) =>
      matchesStatus(a, status) &&
      (!q || a.name.toLowerCase().includes(q) || (a.description ?? "").toLowerCase().includes(q)),
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative">
          <RiSearchLine className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search automations…"
            className="h-8 w-56 pl-8"
            aria-label="Search automations"
          />
        </div>
        <TabGroup tabs={STATUS_TABS} value={status} onChange={(k) => setStatus(k as StatusFilter)} />
        {pendingCount > 0 ? (
          <Link href="/automation/approvals">
            <Badge variant="secondary" className="gap-1">
              <RiCheckboxCircleLine className="size-3.5" /> {pendingCount} awaiting approval
            </Badge>
          </Link>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          <Button onClick={() => setNewOpen(true)} className="gap-1">
            <RiAddLine className="size-4" /> New automation
          </Button>
        </div>
      </div>

      <NewAutomationDialog open={newOpen} onClose={() => setNewOpen(false)} />

      {automations.length === 0 ? (
        <EmptyState
          icon={RiRouteLine}
          title="No automations yet"
          description="Create one to start enrolling customers into a sequence."
          action={
            <Button onClick={() => setNewOpen(true)} variant="outline" className="gap-1">
              <RiAddLine className="size-4" /> New automation
            </Button>
          }
        />
      ) : filtered.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          No automations match this filter.
        </p>
      ) : (
        <div className="grid gap-3">
          {filtered.map((a) => (
            <AutomationRow key={a.id} automation={a} sends={stats?.[a.id]} />
          ))}
        </div>
      )}
    </div>
  );
}

function AutomationRow({ automation: a, sends }: { automation: Automation; sends?: { sent: number; failed: number } }) {
  const [enabled, setEnabled] = useState(a.enabled);
  const [autoSend, setAutoSend] = useState(a.autoSend);
  const [, start] = useTransition();
  const steps = (a.steps ?? []) as AutomationStep[];

  function patch(body: Record<string, unknown>, onErr: () => void) {
    start(async () => {
      const res = await fetch(`/api/automations/${a.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        onErr();
        toast.error("Update failed");
      }
    });
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:items-center">
      {/* Opens the full-screen canvas builder directly. Stats / approvals /
          enrollments / goal live one click away on the builder's "Overview". */}
      <Link href={`/automation/${a.id}/build`} className="min-w-0 flex-1 hover:underline">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium">{a.name}</span>
          {steps.length > 0 ? <Badge variant="outline">{steps.length} step{steps.length === 1 ? "" : "s"}</Badge> : null}
        </div>
        <div className="mt-0.5 text-sm text-muted-foreground">{triggerSummary(a.trigger as AutomationTrigger)}</div>
      </Link>

      <div className="flex items-center gap-4 text-sm">
        <Stat label="Enrolled" value={a.enrolledCount} />
        <Stat label="Pending" value={a.pendingCount} />
        <Stat label="Done" value={a.completedCount} />
        <Stat label="Sent" value={sends?.sent ?? 0} />
        {(sends?.failed ?? 0) > 0 ? (
          <Stat label="Failed" value={sends?.failed ?? 0} valueClass="text-rose-600 dark:text-rose-400" />
        ) : null}
        {a.goal ? (
          <div className="text-center" title={`${a.exitedCount} of ${a.enrolledCount} enrolled met the goal`}>
            <div className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {a.enrolledCount > 0 ? `${Math.round((a.exitedCount / a.enrolledCount) * 100)}%` : "—"}
            </div>
            <div className="text-[11px] text-muted-foreground">Converted</div>
          </div>
        ) : null}
      </div>

      <div className="flex items-center gap-4">
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Enable this automation">
          <Switch
            checked={enabled}
            onCheckedChange={(v) => {
              setEnabled(v);
              patch({ enabled: v }, () => setEnabled(!v));
            }}
          />
          Enabled
        </label>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Send automatically (off = draft for approval)">
          <Switch
            checked={autoSend}
            onCheckedChange={(v) => {
              setAutoSend(v);
              patch({ autoSend: v }, () => setAutoSend(!v));
            }}
          />
          Auto-send
        </label>
        <DeleteAutomationButton id={a.id} name={a.name} />
      </div>
    </div>
  );
}

function Stat({ label, value, valueClass }: { label: string; value: number; valueClass?: string }) {
  return (
    <div className="text-center">
      <div className={cn("font-semibold tabular-nums", valueClass)}>{value}</div>
      <div className="text-[11px] text-muted-foreground">{label}</div>
    </div>
  );
}
