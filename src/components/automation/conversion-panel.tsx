"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiFlaskLine, RiTargetLine, RiShieldCheckLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { appCurrency, formatCurrency, formatNumber } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ConditionEditor } from "./condition-editor";
import { TestRunDialog } from "./test-run-dialog";
import type { AutomationStepStats } from "@/lib/automation/stats";
import type { AutomationGoal, AutomationExitRule } from "@/lib/automation/types";
import type { SegmentCriteria } from "@/lib/segments/types";

const EMPTY_GOAL: SegmentCriteria = { match: "all", conditions: [{ field: "ordersCount", op: "gte", value: 1 }] };
const EMPTY_EXIT: SegmentCriteria = { match: "all", conditions: [{ field: "hasTag", op: "eq", tag: "" }] };

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border bg-card px-3 py-2">
      <div className="text-19 leading-none font-semibold tracking-[-0.02em] tabular-nums">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
      {hint ? <div className="text-10 text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

/** The conversion funnel, goal editor and test-run action for one automation.
 * Shared by the full-screen builder's Enrollments tab (the standalone Overview
 * page was folded into the builder). */
export function ConversionPanel({
  automationId,
  goal,
  exitRule,
  capExempt: capExemptInitial,
  totals,
  attribution,
  currency = appCurrency(),
}: {
  automationId: number;
  goal: AutomationGoal | null;
  exitRule: AutomationExitRule | null;
  capExempt: boolean;
  totals: AutomationStepStats["totals"];
  attribution?: { orders: number; revenue: string; buyers: number };
  currency?: string;
}) {
  const router = useRouter();
  const [testOpen, setTestOpen] = useState(false);
  const [goalOn, setGoalOn] = useState(Boolean(goal));
  const [goalCriteria, setGoalCriteria] = useState<SegmentCriteria>(goal?.criteria ?? EMPTY_GOAL);
  const [savingGoal, setSavingGoal] = useState(false);
  const [exitOn, setExitOn] = useState(Boolean(exitRule));
  const [exitCriteria, setExitCriteria] = useState<SegmentCriteria>(exitRule?.criteria ?? EMPTY_EXIT);
  const [savingExit, setSavingExit] = useState(false);
  const [capExempt, setCapExempt] = useState(capExemptInitial);

  const conversion = totals.conversionRate != null ? `${Math.round(totals.conversionRate * 1000) / 10}%` : "—";

  async function patch(body: Record<string, unknown>): Promise<boolean> {
    const res = await fetch(`/api/automations/${automationId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(d.error ?? "Save failed");
    }
    return true;
  }

  async function saveGoal(next: AutomationGoal | null) {
    setSavingGoal(true);
    try {
      await patch({ goal: next });
      toast.success(next ? "Goal saved" : "Goal removed");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSavingGoal(false);
    }
  }

  async function saveExitRule(next: AutomationExitRule | null) {
    setSavingExit(true);
    try {
      await patch({ exitRule: next });
      toast.success(next ? "Exit rule saved" : "Exit rule removed");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSavingExit(false);
    }
  }

  async function saveCapExempt(next: boolean) {
    setCapExempt(next);
    try {
      await patch({ capExempt: next });
      router.refresh();
    } catch (e) {
      setCapExempt(!next);
      toast.error(e instanceof Error ? e.message : "Save failed");
    }
  }

  return (
    <div className="space-y-5">
      {/* Funnel header */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          <Stat label="Enrolled" value={formatNumber(totals.enrolled)} />
          <Stat label="Active" value={formatNumber(totals.active)} />
          <Stat label="Completed" value={formatNumber(totals.completed)} />
          <Stat label="Converted" value={formatNumber(totals.goalMet)} hint={goal ? "met the goal" : "set a goal below"} />
          <Stat label="Conversion" value={conversion} hint={goal ? "of enrolled" : undefined} />
          {attribution ? (
            <Stat
              label="Attributed revenue"
              value={formatCurrency(attribution.revenue, currency)}
              hint={`${formatNumber(attribution.orders)} order${attribution.orders === 1 ? "" : "s"} · click-attributed`}
            />
          ) : null}
        </div>
        <Button variant="outline" size="sm" onClick={() => setTestOpen(true)}>
          <RiFlaskLine className="size-4" /> Test run
        </Button>
      </div>

      {/* Goal editor */}
      <div className="rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium">
            <RiTargetLine className="size-4 text-muted-foreground" /> Conversion goal
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={goalOn}
              onChange={(e) => {
                setGoalOn(e.target.checked);
                if (!e.target.checked) void saveGoal(null);
              }}
              className="size-4 accent-[var(--primary)]"
            />
            {goalOn ? "On" : "Off"}
          </label>
        </div>
        {goalOn ? (
          <div className="mt-3 space-y-2">
            <p className="text-xs text-muted-foreground">
              When an enrolled contact meets this rule, they exit the automation as a conversion — and no later step can
              message them. Checked each time an enrollment is due.
            </p>
            <ConditionEditor value={goalCriteria} onChange={setGoalCriteria} />
            <Button size="sm" onClick={() => saveGoal({ criteria: goalCriteria })} disabled={savingGoal}>
              {savingGoal ? <RiLoader4Line className="size-4 animate-spin" /> : null} Save goal
            </Button>
          </div>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">
            No goal set — enrollments run to the end. Turn this on to measure conversions and stop messaging people once
            they&apos;ve converted.
          </p>
        )}
      </div>

      {/* Guardrails: exit rule (suppression) + frequency-cap exemption */}
      <div className="rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium">
            <RiShieldCheckLine className="size-4 text-muted-foreground" /> Exit rule
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={exitOn}
              onChange={(e) => {
                setExitOn(e.target.checked);
                if (!e.target.checked) void saveExitRule(null);
              }}
              className="size-4 accent-[var(--primary)]"
            />
            {exitOn ? "On" : "Off"}
          </label>
        </div>
        {exitOn ? (
          <div className="mt-3 space-y-2">
            <p className="text-xs text-muted-foreground">
              When an enrolled contact matches this rule, they leave the automation quietly — no further steps run, and it
              doesn&apos;t count as a conversion. Checked each time an enrollment is due (the goal wins if both match).
            </p>
            <ConditionEditor value={exitCriteria} onChange={setExitCriteria} />
            <Button size="sm" onClick={() => saveExitRule({ criteria: exitCriteria })} disabled={savingExit}>
              {savingExit ? <RiLoader4Line className="size-4 animate-spin" /> : null} Save exit rule
            </Button>
          </div>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">
            No exit rule — contacts only leave by finishing, converting, or unsubscribing. Turn this on to pull people out
            early (for example anyone who gains a stop-list tag).
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <div>
            <div className="text-sm font-medium">Ignore frequency cap</div>
            <p className="text-xs text-muted-foreground">
              Let this automation send even when a contact has hit the project-wide message cap — for transactional flows
              that must always deliver.
            </p>
          </div>
          <Switch checked={capExempt} onCheckedChange={(v) => void saveCapExempt(v)} />
        </div>
      </div>

      <TestRunDialog automationId={automationId} open={testOpen} onClose={() => setTestOpen(false)} />
    </div>
  );
}
