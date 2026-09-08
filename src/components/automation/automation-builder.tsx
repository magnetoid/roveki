"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiAddLine, RiSaveLine, RiDeleteBinLine, RiUserAddLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TriggerPicker } from "./trigger-picker";
import { StepCard } from "./step-card";
import { stepSummary } from "./nodes";
import { STEP_PICKER, newStep } from "./defaults";
import type { Automation, MessageTemplateRow } from "@/db/schema";
import type { AutomationTrigger, AutomationStep, StepKind } from "@/lib/automation/types";

const inputCls = "h-9 rounded-md border bg-background px-2.5 text-sm";

export function AutomationBuilder({
  automation,
  segments,
  templates,
}: {
  automation: Automation;
  segments: { id: number; name: string; mode?: string | null }[];
  templates: MessageTemplateRow[];
}) {
  const router = useRouter();
  const [name, setName] = useState(automation.name);
  const [description, setDescription] = useState(automation.description ?? "");
  const [trigger, setTrigger] = useState<AutomationTrigger>(automation.trigger as AutomationTrigger);
  const [steps, setSteps] = useState<AutomationStep[]>((automation.steps as AutomationStep[]) ?? []);
  const [picking, setPicking] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [saving, startSave] = useTransition();
  const [enrolling, startEnroll] = useTransition();
  // Canvas automations are edited on the Canvas tab; the Sequence tab must
  // never PATCH `steps` for them — the store would NULL the canvas (its
  // node ids are the join key for per-step designs and stats), and this flat
  // list can't maintain branch jumps anyway. Steps render read-only instead.
  const canvasOwned = Boolean(automation.canvas);

  function addStep(kind: StepKind) {
    setSteps((s) => [...s, newStep(kind)]);
    setPicking(false);
  }
  function updateStep(i: number, s: AutomationStep) {
    setSteps((prev) => prev.map((p, idx) => (idx === i ? s : p)));
  }
  function deleteStep(i: number) {
    setSteps((prev) => prev.filter((_, idx) => idx !== i));
  }
  function moveStep(i: number, dir: -1 | 1) {
    setSteps((prev) => {
      const j = i + dir;
      if (j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  function save() {
    startSave(async () => {
      const res = await fetch(`/api/automations/${automation.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(canvasOwned ? { name, description, trigger } : { name, description, trigger, steps }),
      });
      if (res.ok) {
        toast.success("Saved");
        router.refresh();
      } else {
        toast.error("Save failed");
      }
    });
  }

  function enrollFromTrigger() {
    startEnroll(async () => {
      const body =
        trigger.type === "segment"
          ? { segmentId: trigger.segmentId, criteria: trigger.criteria }
          : {};
      const res = await fetch(`/api/automations/${automation.id}/enroll`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { enrolled?: number; error?: string };
      if (res.ok) {
        toast.success(`Enrolled ${data.enrolled ?? 0} customer${data.enrolled === 1 ? "" : "s"}`);
        router.refresh();
      } else toast.error(data.error ?? "Enroll failed");
    });
  }

  function remove() {
    startSave(async () => {
      const res = await fetch(`/api/automations/${automation.id}`, { method: "DELETE" });
      if (res.ok) {
        toast.success("Deleted");
        router.push("/automation");
      } else toast.error("Delete failed");
    });
  }

  return (
    <div className="space-y-5">
      {/* Name + description */}
      <div className="space-y-2 rounded-lg border bg-card p-4">
        <input className={`${inputCls} w-full text-base font-medium`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Automation name" />
        <input className={`${inputCls} w-full`} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description (optional)" />
      </div>

      {/* Trigger */}
      <div className="rounded-lg border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Trigger</h3>
        <TriggerPicker value={trigger} onChange={setTrigger} segments={segments} />
        {trigger.type === "segment" ? (
          <Button variant="outline" size="sm" className="mt-3 gap-1" onClick={enrollFromTrigger} disabled={enrolling || !trigger.segmentId}>
            <RiUserAddLine className="size-4" /> Enroll matching now
          </Button>
        ) : null}
      </div>

      {/* Steps */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Sequence</h3>
        {canvasOwned ? (
          <p className="rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground">
            This flow is edited on the <span className="font-medium text-foreground">Canvas</span> tab — the sequence
            below is read-only. (Name, description and trigger still save from here.)
          </p>
        ) : null}
        {steps.length === 0 ? (
          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">No steps yet. Add the first one below.</p>
        ) : canvasOwned ? (
          <ol className="space-y-1.5">
            {steps.map((s, i) => (
              <li key={i} className="flex items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm">
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold">{i + 1}</span>
                <span className="truncate">{stepSummary(s)}</span>
              </li>
            ))}
          </ol>
        ) : (
          steps.map((s, i) => (
            <StepCard
              key={i}
              step={s}
              index={i}
              total={steps.length}
              templates={templates}
              onChange={(ns) => updateStep(i, ns)}
              onDelete={() => deleteStep(i)}
              onMove={(dir) => moveStep(i, dir)}
            />
          ))
        )}

        {/* Add-step picker (plain-React dropdown) */}
        {canvasOwned ? null : (
          <div className="relative">
            <Button variant="outline" className="gap-1" onClick={() => setPicking((p) => !p)}>
              <RiAddLine className="size-4" /> Add step
            </Button>
            {picking ? (
              <div className="absolute z-20 mt-1 w-64 rounded-lg border bg-popover p-1 shadow-lg">
                {STEP_PICKER.map((s) => (
                  <button key={s.kind} onClick={() => addStep(s.kind)} className="flex w-full flex-col rounded-md px-2.5 py-1.5 text-left hover:bg-accent">
                    <span className="text-sm font-medium">{s.label}</span>
                    <span className="text-xs text-muted-foreground">{s.hint}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="flex items-center justify-between border-t pt-4">
        <Button variant="ghost" className="gap-1 text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => setConfirmingDelete(true)}>
          <RiDeleteBinLine className="size-4" /> Delete
        </Button>
        <Button className="gap-1" onClick={save} disabled={saving}>
          <RiSaveLine className="size-4" /> Save
        </Button>
      </div>

      <ConfirmDialog
        open={confirmingDelete}
        title="Delete this automation?"
        description="This deletes the automation and all its enrollments."
        confirmLabel="Delete"
        destructive
        onConfirm={remove}
        onClose={() => setConfirmingDelete(false)}
      />
    </div>
  );
}
