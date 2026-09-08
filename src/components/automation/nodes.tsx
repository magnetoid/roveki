"use client";

/**
 * Custom React Flow node renderers for the canvas automation builder.
 * Each kind carries a distinct colour identity (left accent bar + icon chip);
 * nodes lift on hover, show a validation badge when invalid, and branch nodes
 * (condition / A-B split) expose two colour-coded bottom handles.
 */
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { RiPulseLine, RiErrorWarningLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { STEP_ICONS } from "./step-card";
import { CHANNEL_OPTIONS, CONDITION_FIELDS, OP_OPTIONS } from "./defaults";
import { STEP_LABELS, type AutomationStep, type StepKind } from "@/lib/automation/types";

/** Per-node live counters overlaid on the canvas (from getStepStats). */
export type NodeStats = {
  sent: number;
  failed: number;
  skipped: number;
  pendingApproval: number;
  waitingHere: number;
  branchA: number;
  branchB: number;
  opened: number;
  clicked: number;
};

/** One data shape for every node keeps the React Flow generics simple:
 * step nodes carry `step`, the trigger carries `triggerLabel`, the builder
 * injects `invalid` + the human `error` for nodes flagged by validateCanvas,
 * and optional `stats` for the live count badges on the detail page. */
export type CanvasNodeData = {
  step?: AutomationStep;
  triggerLabel?: string;
  invalid?: boolean;
  error?: string;
  stats?: NodeStats;
};

export type FlowNode = Node<CanvasNodeData>;

/** Per-kind visual identity: the icon-chip tint, the left accent bar, and the
 * source-handle colour so the node reads at a glance. */
const KIND_STYLE: Record<string, { chip: string; bar: string; dot: string }> = {
  trigger: { chip: "bg-primary/10 text-primary", bar: "bg-primary", dot: "!bg-primary" },
  send_message: { chip: "bg-sky-500/15 text-sky-600 dark:text-sky-400", bar: "bg-sky-500", dot: "!bg-sky-500" },
  wait: { chip: "bg-amber-500/15 text-amber-600 dark:text-amber-400", bar: "bg-amber-500", dot: "!bg-amber-500" },
  condition: { chip: "bg-violet-500/15 text-violet-600 dark:text-violet-400", bar: "bg-violet-500", dot: "!bg-violet-500" },
  split: { chip: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400", bar: "bg-indigo-500", dot: "!bg-indigo-500" },
  add_tag: { chip: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400", bar: "bg-emerald-500", dot: "!bg-emerald-500" },
  create_task: { chip: "bg-orange-500/15 text-orange-600 dark:text-orange-400", bar: "bg-orange-500", dot: "!bg-orange-500" },
};
const kindStyle = (k: string) => KIND_STYLE[k] ?? KIND_STYLE.send_message;

/** One-line config summary shown under the kind label. */
export function stepSummary(step: AutomationStep): string {
  switch (step.kind) {
    case "send_message": {
      const channel = CHANNEL_OPTIONS.find((c) => c.value === step.channel)?.label ?? step.channel;
      const text = (step.subject || step.body.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
      return `${channel} · ${text || "no content yet"}`;
    }
    case "wait":
      return `Wait ${step.amount} ${step.amount === 1 ? step.unit.slice(0, -1) : step.unit}`;
    case "condition": {
      const cond = step.criteria?.conditions?.[0];
      if (!cond) return "If matches criteria";
      const field = CONDITION_FIELDS.find((f) => f.value === cond.field);
      if (field?.kind === "tag") return `If has tag “${cond.tag || "…"}”`;
      const op = OP_OPTIONS.find((o) => o.value === cond.op)?.label ?? cond.op;
      return `If ${field?.label.toLowerCase() ?? cond.field} ${op} ${cond.value ?? "…"}`;
    }
    case "split":
      return `A/B split ${step.percentA}% / ${100 - step.percentA}%`;
    case "add_tag":
      return `Tag: ${step.tag || "…"}`;
    case "create_task":
      return `Task: ${step.title || "…"}`;
  }
}

/** A compact row of live counters shown under a node on the detail canvas. */
function StatBadges({ stats, kind }: { stats?: NodeStats; kind: StepKind }) {
  if (!stats) return null;
  const chips: { label: string; value: number; cls: string }[] = [];
  if (kind === "split") {
    chips.push({ label: "A", value: stats.branchA, cls: "text-emerald-700 dark:text-emerald-400" });
    chips.push({ label: "B", value: stats.branchB, cls: "text-rose-700 dark:text-rose-400" });
  } else {
    if (stats.sent) chips.push({ label: "sent", value: stats.sent, cls: "text-emerald-700 dark:text-emerald-400" });
    if (stats.opened) chips.push({ label: "opened", value: stats.opened, cls: "text-violet-700 dark:text-violet-400" });
    if (stats.clicked) chips.push({ label: "clicked", value: stats.clicked, cls: "text-indigo-700 dark:text-indigo-400" });
    if (stats.pendingApproval) chips.push({ label: "to approve", value: stats.pendingApproval, cls: "text-amber-700 dark:text-amber-400" });
    if (stats.failed) chips.push({ label: "failed", value: stats.failed, cls: "text-rose-700 dark:text-rose-400" });
    if (stats.skipped) chips.push({ label: "skipped", value: stats.skipped, cls: "text-muted-foreground" });
  }
  if (stats.waitingHere) chips.push({ label: "here now", value: stats.waitingHere, cls: "text-sky-700 dark:text-sky-400" });
  if (!chips.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1 border-t pt-2 text-[10px] font-medium tabular-nums">
      {chips.map((c) => (
        <span key={c.label} className={cn("rounded bg-muted px-1.5 py-0.5", c.cls)}>
          {c.value} {c.label}
        </span>
      ))}
    </div>
  );
}

const handleCls = "!size-2.5 !rounded-full !border-2 !border-background !bg-muted-foreground";
const branchHandleCls = "!size-3 !rounded-full !border-2 !border-background";

function NodeShell({
  kind,
  selected,
  invalid,
  error,
  children,
}: {
  kind: string;
  selected?: boolean;
  invalid?: boolean;
  error?: string;
  children: React.ReactNode;
}) {
  const st = kindStyle(kind);
  return (
    <div
      className={cn(
        "group relative w-56 overflow-hidden rounded-lg border bg-card p-3 pl-3.5 shadow-sm transition-all duration-150",
        "hover:-translate-y-px hover:border-foreground/25 hover:shadow-md",
        selected && "border-primary/50 ring-2 ring-primary/50",
        invalid && "border-destructive/60 ring-2 ring-destructive/60",
      )}
    >
      <span className={cn("absolute inset-y-0 left-0 w-1.5", st.bar)} />
      {invalid && error ? (
        <span className="absolute right-1.5 top-1.5 text-destructive" title={error}>
          <RiErrorWarningLine className="size-3.5" />
        </span>
      ) : null}
      {children}
    </div>
  );
}

function NodeHeader({
  icon: Icon,
  label,
  summary,
  kind,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  summary: string;
  kind: string;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-md", kindStyle(kind).chip)}>
        <Icon className="size-4" />
      </span>
      <div className="min-w-0">
        <div className="truncate text-xs font-semibold">{label}</div>
        <div className="truncate text-xs text-muted-foreground">{summary}</div>
      </div>
    </div>
  );
}

export function TriggerNode({ data, selected }: NodeProps<FlowNode>) {
  return (
    <NodeShell kind="trigger" selected={selected} invalid={data.invalid} error={data.error}>
      <NodeHeader icon={RiPulseLine} label="Trigger" summary={data.triggerLabel ?? "Entry point"} kind="trigger" />
      <Handle type="source" position={Position.Bottom} className={cn(handleCls, "!bg-primary")} />
    </NodeShell>
  );
}

export function StepNode({ data, selected, type }: NodeProps<FlowNode>) {
  const kind = type as StepKind;
  const Icon = STEP_ICONS[kind];
  return (
    <NodeShell kind={kind} selected={selected} invalid={data.invalid} error={data.error}>
      <NodeHeader
        icon={Icon}
        label={STEP_LABELS[kind]}
        summary={data.step ? stepSummary(data.step) : "Not configured"}
        kind={kind}
      />
      <StatBadges stats={data.stats} kind={kind} />
      <Handle type="target" position={Position.Top} className={handleCls} />
      <Handle type="source" position={Position.Bottom} className={cn(handleCls, kindStyle(kind).dot)} />
    </NodeShell>
  );
}

/** Two-branch node used for both conditions and A/B splits (same true/false
 * handle plumbing). Labels differ: Yes/No for a rule, A/B for a split. */
function BranchNode({ data, selected, kind }: NodeProps<FlowNode> & { kind: "condition" | "split" }) {
  const Icon = STEP_ICONS[kind];
  const isSplit = kind === "split";
  return (
    <NodeShell kind={kind} selected={selected} invalid={data.invalid} error={data.error}>
      <NodeHeader
        icon={Icon}
        label={STEP_LABELS[kind]}
        summary={data.step ? stepSummary(data.step) : "Not configured"}
        kind={kind}
      />
      <div className="mt-2 flex items-center justify-between gap-1 text-[10px] font-semibold leading-none">
        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-400">{isSplit ? "A" : "✓ Yes"}</span>
        <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-700 dark:text-rose-400">{isSplit ? "B" : "✗ No"}</span>
      </div>
      <StatBadges stats={data.stats} kind={kind} />
      <Handle type="target" position={Position.Top} className={handleCls} />
      <Handle type="source" id="true" position={Position.Bottom} style={{ left: "28%" }} className={cn(branchHandleCls, "!bg-emerald-500")} />
      <Handle type="source" id="false" position={Position.Bottom} style={{ left: "72%" }} className={cn(branchHandleCls, "!bg-rose-500")} />
    </NodeShell>
  );
}

export function ConditionNode(props: NodeProps<FlowNode>) {
  return <BranchNode {...props} kind="condition" />;
}

export function SplitNode(props: NodeProps<FlowNode>) {
  return <BranchNode {...props} kind="split" />;
}

/** Node-type registry: one renderer per kind + the trigger. */
export const nodeTypes = {
  trigger: TriggerNode,
  send_message: StepNode,
  wait: StepNode,
  condition: ConditionNode,
  split: SplitNode,
  add_tag: StepNode,
  create_task: StepNode,
};
