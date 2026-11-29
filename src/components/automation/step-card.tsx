"use client";

import {
  RiArrowUpSLine,
  RiArrowDownSLine,
  RiDeleteBinLine,
  RiSendPlaneLine,
  RiTimerLine,
  RiGitBranchLine,
  RiPaletteLine,
  RiPriceTag3Line,
  RiCheckboxCircleLine,
  RiFlaskLine,
  type RemixiconComponentType,
} from "@/lib/icons/remix-shim";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RichTextEditor } from "@/components/ui/rich-text-editor";
import { ConditionEditor } from "./condition-editor";
import { CHANNEL_OPTIONS } from "./defaults";
import { STEP_LABELS, type AutomationStep } from "@/lib/automation/types";
import type { MessageTemplateRow } from "@/db/schema";
import type { MessageChannel } from "@/lib/messaging";

const inputCls = "h-9 rounded-lg border bg-background px-2 text-sm";

export const STEP_ICONS: Record<AutomationStep["kind"], RemixiconComponentType> = {
  send_message: RiSendPlaneLine,
  wait: RiTimerLine,
  condition: RiGitBranchLine,
  split: RiFlaskLine,
  add_tag: RiPriceTag3Line,
  create_task: RiCheckboxCircleLine,
};

/**
 * The per-kind config editors, shared by the linear StepCard and the canvas
 * builder's config drawer. `stacked` forces a single-column layout for narrow
 * containers (the drawer); `showConditionFalse` hides the legacy linear
 * "if false" selector when branches are drawn as edges on the canvas.
 */
export function StepFields({
  step,
  templates,
  onChange,
  stacked = false,
  showConditionFalse = true,
  onTestSend,
  designHref,
  designHint,
}: {
  step: AutomationStep;
  templates: MessageTemplateRow[];
  onChange: (s: AutomationStep) => void;
  stacked?: boolean;
  showConditionFalse?: boolean;
  /** When provided on a send_message step, renders a "Send test to me" button. */
  onTestSend?: () => void;
  /** Email steps: link to the full-screen email designer for this node. */
  designHref?: string | null;
  /** Shown instead of the design link when it isn't available yet ("Save the canvas first"). */
  designHint?: string | null;
}) {
  const row = stacked ? "flex flex-col gap-2" : "flex flex-col gap-2 sm:flex-row sm:items-center";
  const w = (cls: string) => (stacked ? "h-9 w-full" : `h-9 w-full ${cls}`);

  return (
    <>
      {step.kind === "send_message" ? (
        <div className="space-y-2">
          <div className={row}>
            <Select value={step.channel} onValueChange={(v) => onChange({ ...step, channel: v as MessageChannel })}>
              <SelectTrigger className={w("sm:w-[200px]")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CHANNEL_OPTIONS.map((c) => (
                  <SelectItem key={c.value} value={c.value}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value=""
              onValueChange={(v) => {
                const t = templates.find((t) => String(t.id) === v);
                if (t) onChange({ ...step, templateKey: String(t.id), subject: t.subject ?? step.subject, body: t.body });
              }}
            >
              <SelectTrigger className={w("sm:w-[220px]")}>
                <SelectValue placeholder="Insert a template…" />
              </SelectTrigger>
              <SelectContent>
                {templates.map((t) => (
                  <SelectItem key={t.id} value={String(t.id)}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {step.channel === "email" ? (
            <input
              className={`${inputCls} w-full`}
              placeholder="Subject"
              value={step.subject ?? ""}
              onChange={(e) => onChange({ ...step, subject: e.target.value })}
            />
          ) : null}
          {step.channel === "email" && designHref ? (
            <a
              href={designHref}
              className="inline-flex items-center gap-1.5 rounded-md border bg-primary/5 px-2.5 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
            >
              <RiPaletteLine className="size-3.5" /> {step.designed ? "Edit in email designer" : "Design email"}
            </a>
          ) : step.channel === "email" && designHint ? (
            <p className="text-xs text-muted-foreground">{designHint}</p>
          ) : null}
          {step.designed && step.channel === "email" ? (
            // Designer-owned body: hide Lexical — it would mangle the compiled
            // MJML output. The designer is the only editor for this step now.
            <div className="rounded-md border border-dashed bg-muted/30 p-3 text-xs text-muted-foreground">
              This email is edited in the email designer.
            </div>
          ) : (
            <RichTextEditor
              value={step.body}
              onChange={(html) => onChange({ ...step, body: html })}
              placeholder="Message body — use {name}, {clinic}, {product}"
              minHeight="5rem"
            />
          )}
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">Variables: {"{name}"}, {"{clinic}"}, {"{product}"}. Non-email channels send plain text.</p>
            {onTestSend ? (
              <button
                type="button"
                onClick={onTestSend}
                className="shrink-0 rounded-md border px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                Send test to me
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {step.kind === "wait" ? (
        <div className="space-y-2">
          <div className={row}>
            <span className="text-sm text-muted-foreground">Wait</span>
            <input
              type="number"
              min={1}
              className={`${inputCls} w-20`}
              value={step.amount}
              onChange={(e) => onChange({ ...step, amount: Math.max(1, Number(e.target.value) || 1) })}
            />
            <Select value={step.unit} onValueChange={(v) => onChange({ ...step, unit: v as "hours" | "days" })}>
              <SelectTrigger className={w("sm:w-[120px]")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="hours">hours</SelectItem>
                <SelectItem value="days">days</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className={row}>
            <span className="text-sm text-muted-foreground">then land on</span>
            <Select
              value={step.untilDow == null ? "any" : String(step.untilDow)}
              onValueChange={(v) => {
                const next = { ...step };
                if (v === "any" || v === "") delete next.untilDow;
                else next.untilDow = Number(v);
                onChange(next);
              }}
            >
              <SelectTrigger className={w("sm:w-[140px]")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">any day</SelectItem>
                <SelectItem value="1">Monday</SelectItem>
                <SelectItem value="2">Tuesday</SelectItem>
                <SelectItem value="3">Wednesday</SelectItem>
                <SelectItem value="4">Thursday</SelectItem>
                <SelectItem value="5">Friday</SelectItem>
                <SelectItem value="6">Saturday</SelectItem>
                <SelectItem value="0">Sunday</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-sm text-muted-foreground">at</span>
            <input
              type="time"
              className={`${inputCls} w-28`}
              value={step.untilTime ?? ""}
              onChange={(e) => {
                const next = { ...step };
                if (e.target.value) next.untilTime = e.target.value;
                else delete next.untilTime;
                onChange(next);
              }}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Leave “any day” and the time blank for a plain delay. Times are in the project timezone.
          </p>
        </div>
      ) : null}

      {step.kind === "condition" ? (
        <div className="space-y-2">
          <ConditionEditor value={step.criteria} onChange={(c) => onChange({ ...step, criteria: c })} stacked={stacked} />
          {showConditionFalse ? (
            <div className={`${row} text-sm text-muted-foreground`}>
              <span>If false:</span>
              <Select value={step.onFalse} onValueChange={(v) => onChange({ ...step, onFalse: v as "skip_to_end" | "skip_next" })}>
                <SelectTrigger className={w("sm:w-[200px]")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="skip_to_end">Exit the automation</SelectItem>
                  <SelectItem value="skip_next">Skip the next step</SelectItem>
                </SelectContent>
              </Select>
            </div>
          ) : null}
        </div>
      ) : null}

      {step.kind === "split" ? (
        <div className="space-y-2">
          <div className={row}>
            <span className="text-sm text-muted-foreground">Send</span>
            <input
              type="number"
              min={1}
              max={99}
              className={`${inputCls} w-20`}
              value={step.percentA}
              onChange={(e) => onChange({ ...step, percentA: Math.max(1, Math.min(99, Number(e.target.value) || 1)) })}
            />
            <span className="text-sm text-muted-foreground">% down branch A, {100 - step.percentA}% down branch B</span>
          </div>
          <p className="text-xs text-muted-foreground">
            Each contact is assigned once, at random but consistently — connect the A (green) and B (red) handles to the two
            paths you want to compare.
          </p>
        </div>
      ) : null}

      {step.kind === "add_tag" ? (
        <input
          className={`${inputCls} w-full`}
          placeholder="Tag to add"
          value={step.tag}
          onChange={(e) => onChange({ ...step, tag: e.target.value })}
        />
      ) : null}

      {step.kind === "create_task" ? (
        <div className="space-y-2">
          <input
            className={`${inputCls} w-full`}
            placeholder="Task title"
            value={step.title}
            onChange={(e) => onChange({ ...step, title: e.target.value })}
          />
          <div className={row}>
            <Select value={step.priority ?? "normal"} onValueChange={(v) => onChange({ ...step, priority: v as "low" | "normal" | "high" })}>
              <SelectTrigger className={w("sm:w-[130px]")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="low">Low</SelectItem>
                <SelectItem value="normal">Normal</SelectItem>
                <SelectItem value="high">High</SelectItem>
              </SelectContent>
            </Select>
            <input
              type="number"
              min={0}
              className={`${inputCls} w-full ${stacked ? "" : "sm:w-32"}`}
              placeholder="Due in days"
              value={step.dueInDays ?? ""}
              onChange={(e) => onChange({ ...step, dueInDays: e.target.value ? Number(e.target.value) : undefined })}
            />
          </div>
        </div>
      ) : null}
    </>
  );
}

export function StepCard({
  step,
  index,
  total,
  templates,
  onChange,
  onDelete,
  onMove,
}: {
  step: AutomationStep;
  index: number;
  total: number;
  templates: MessageTemplateRow[];
  onChange: (s: AutomationStep) => void;
  onDelete: () => void;
  onMove: (dir: -1 | 1) => void;
}) {
  const Icon = STEP_ICONS[step.kind];

  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-medium">
          <span className="flex size-6 items-center justify-center rounded-full bg-muted text-xs tabular-nums">{index + 1}</span>
          <Icon className="size-4 text-muted-foreground" />
          {STEP_LABELS[step.kind]}
        </div>
        <div className="flex items-center gap-1">
          <button onClick={() => onMove(-1)} disabled={index === 0} className="rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-30" title="Move up">
            <RiArrowUpSLine className="size-4" />
          </button>
          <button onClick={() => onMove(1)} disabled={index === total - 1} className="rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-30" title="Move down">
            <RiArrowDownSLine className="size-4" />
          </button>
          <button onClick={onDelete} className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" title="Delete step">
            <RiDeleteBinLine className="size-4" />
          </button>
        </div>
      </div>

      <StepFields step={step} templates={templates} onChange={onChange} />
    </div>
  );
}
