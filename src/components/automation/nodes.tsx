"use client";

/**
 * Custom React Flow node renderers for the canvas automation builder.
 *
 * A node card answers two questions at once: what this step is CONFIGURED to do
 * (header + config line) and what it HAS DONE (the counter row on its own
 * hairline border). The second is the reason the card is 336px wide rather than
 * 224px — three counters have to sit on one line to be read at a glance, and a
 * builder that can only show a flow's shape makes you leave the canvas to find
 * out whether the flow is working.
 *
 * Every counter, label and branch note comes from the pure `builder-copy`
 * module (ADR 0016) — nothing here decides what a number means.
 */
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { RiPulseLine, RiErrorWarningLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { TONE_TEXT } from "@/components/briefing/tone";
import { STEP_ICONS } from "./step-card";
import { CHANNEL_OPTIONS, CONDITION_FIELDS, OP_OPTIONS } from "./defaults";
import { EMPTY_COUNTS, branchFooter, nodeCounters, type NodeCounts } from "@/lib/automation/builder-copy";
import { STEP_LABELS, type AutomationStep, type StepKind } from "@/lib/automation/types";

/** Per-node live counters overlaid on the canvas (from getStepStats). The
 * shape is `builder-copy`'s, so the copy module and the renderer can never
 * disagree about what a field means. */
export type NodeStats = NodeCounts;

/** One data shape for every node keeps the React Flow generics simple:
 * step nodes carry `step`, the trigger carries its three resolved lines, the
 * builder injects `invalid` + the human `error` for nodes flagged by
 * validateCanvas, and optional `stats` for the live counter row. */
export type CanvasNodeData = {
  step?: AutomationStep;
  /** Trigger node: the resolved sentence, the kind word on the band, the
   * cadence + enrolled sub-line. Computed in builder-copy. */
  triggerLabel?: string;
  triggerKind?: string;
  triggerSub?: string;
  invalid?: boolean;
  error?: string;
  stats?: NodeStats;
  /** The flow drafts for approval (automations.autoSend === false). */
  approvalFirst?: boolean;
  /** Resolved message-template name for a send step, if it names one. */
  templateName?: string | null;
  /** Labels of the steps the true/false handles lead to (null = ends the flow),
   * read off the live graph so the footer stays true when someone rewires. */
  yesTarget?: string | null;
  noTarget?: string | null;
};

export type FlowNode = Node<CanvasNodeData>;

/** Per-kind visual identity: the icon-chip tint, the left accent bar, the
 * header dot and the source-handle colour so the node reads at a glance. */
const KIND_STYLE: Record<string, { chip: string; bar: string; dot: string; handle: string }> = {
  trigger: { chip: "bg-primary/10 text-primary", bar: "bg-primary", dot: "bg-primary", handle: "!bg-primary" },
  send_message: { chip: "bg-sky-500/15 text-sky-600 dark:text-sky-400", bar: "bg-sky-500", dot: "bg-sky-500", handle: "!bg-sky-500" },
  wait: { chip: "bg-amber-500/15 text-amber-600 dark:text-amber-400", bar: "bg-amber-500", dot: "bg-amber-500", handle: "!bg-amber-500" },
  condition: { chip: "bg-violet-500/15 text-violet-600 dark:text-violet-400", bar: "bg-violet-500", dot: "bg-violet-500", handle: "!bg-violet-500" },
  split: { chip: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400", bar: "bg-indigo-500", dot: "bg-indigo-500", handle: "!bg-indigo-500" },
  add_tag: { chip: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400", bar: "bg-emerald-500", dot: "bg-emerald-500", handle: "!bg-emerald-500" },
  create_task: { chip: "bg-orange-500/15 text-orange-600 dark:text-orange-400", bar: "bg-orange-500", dot: "bg-orange-500", handle: "!bg-orange-500" },
};
const kindStyle = (k: string) => KIND_STYLE[k] ?? KIND_STYLE.send_message;

/** The rule a condition tests, as a sentence. */
function conditionSentence(step: AutomationStep): string {
  if (step.kind !== "condition") return "";
  const cond = step.criteria?.conditions?.[0];
  if (!cond) return "If matches criteria";
  const field = CONDITION_FIELDS.find((f) => f.value === cond.field);
  if (field?.kind === "tag") return `If has tag “${cond.tag || "…"}”`;
  const op = OP_OPTIONS.find((o) => o.value === cond.op)?.label ?? cond.op;
  return `If ${field?.label.toLowerCase() ?? cond.field} ${op} ${cond.value ?? "…"}`;
}

/** The message a send step carries, as plain text. */
function contentPreview(step: AutomationStep): string {
  if (step.kind !== "send_message") return "";
  return (step.subject || step.body.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

/** One-line config summary shown under the kind label. Kept for the linear
 * Sequence editor, which lists steps without the canvas's two-line card. */
export function stepSummary(step: AutomationStep): string {
  switch (step.kind) {
    case "send_message": {
      const channel = CHANNEL_OPTIONS.find((c) => c.value === step.channel)?.label ?? step.channel;
      return `${channel} · ${contentPreview(step) || "no content yet"}`;
    }
    case "wait":
      return `Wait ${step.amount} ${step.amount === 1 ? step.unit.slice(0, -1) : step.unit}`;
    case "condition":
      return conditionSentence(step);
    case "split":
      return `A/B split ${step.percentA}% / ${100 - step.percentA}%`;
    case "add_tag":
      return `Tag: ${step.tag || "…"}`;
    case "create_task":
      return `Task: ${step.title || "…"}`;
  }
}

/**
 * The short right-aligned config on the header row — what the step is pointed
 * at, not what it says. A send step names its template rather than its channel
 * where it has one, because "which email is this" is the question a reader
 * scanning a flow actually has.
 */
function headerConfig(step: AutomationStep | undefined, templateName?: string | null): string {
  if (!step) return "not configured";
  switch (step.kind) {
    case "send_message":
      if (templateName) return `template: ${templateName}`;
      return CHANNEL_OPTIONS.find((c) => c.value === step.channel)?.label ?? step.channel;
    case "wait":
      return `${step.amount} ${step.amount === 1 ? step.unit.slice(0, -1) : step.unit}`;
    case "condition":
      return "";
    case "split":
      return `${step.percentA}% / ${100 - step.percentA}%`;
    case "add_tag":
      return `tags “${step.tag || "…"}”`;
    case "create_task":
      return step.title ? `“${step.title}”` : "no title yet";
  }
}

/** The body line under the header — only where a step has content worth
 * reading. A wait or a tag says everything it has to say in its header. */
function bodyLine(step: AutomationStep | undefined): string {
  if (!step) return "";
  if (step.kind === "send_message") return contentPreview(step) || "no content yet";
  if (step.kind === "condition") return conditionSentence(step);
  return "";
}

/* ------------------------------------------------------------------ */
/* Card chrome                                                         */
/* ------------------------------------------------------------------ */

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
        "group relative w-[336px] overflow-hidden rounded-[10px] border bg-card shadow-sm transition-all duration-150",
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

/** Kind on the left, what it is pointed at on the right. The optional `pill` is
 * the one thing allowed to outrank the config line: work waiting on a person. */
function NodeHeader({
  icon: Icon,
  label,
  kind,
  config,
  pill,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  kind: string;
  config?: string;
  pill?: { value: string; label: string; title: string } | null;
}) {
  return (
    <div className="flex items-center justify-between gap-2 py-2.5 pl-3.5 pr-3">
      <span className="flex min-w-0 items-center gap-2">
        <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-md", kindStyle(kind).chip)}>
          <Icon className="size-3.5" />
        </span>
        <span className="truncate text-[12.5px] font-black text-foreground">{label}</span>
      </span>
      {pill ? (
        <span
          title={pill.title}
          className="shrink-0 rounded-full border border-amber-500/25 bg-amber-500/10 px-2 py-[1px] text-[10.5px] font-black tabular-nums text-amber-600 dark:text-amber-400"
        >
          {pill.value} {pill.label}
        </span>
      ) : config ? (
        <span className="max-w-[46%] truncate text-[11px] text-muted-foreground" title={config}>
          {config}
        </span>
      ) : null}
    </div>
  );
}

/** The counter row: what this step has actually done. Absent entirely when
 * there is nothing to report — an empty row of zeros is worse than no row. */
function CounterRow({ stats, kind, approvalFirst }: { stats?: NodeStats; kind: StepKind; approvalFirst: boolean }) {
  if (!stats) return null;
  const counters = nodeCounters({ kind, counts: stats, approvalFirst });
  if (!counters.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 border-t px-3.5 py-2 text-[11.5px] text-muted-foreground">
      {counters.map((c) => (
        <span key={c.key} title={c.title}>
          <span className={cn("font-black tabular-nums", c.tone === "neutral" ? "text-foreground" : TONE_TEXT[c.tone])}>
            {c.value}
          </span>{" "}
          {c.label}
        </span>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Node kinds                                                          */
/* ------------------------------------------------------------------ */

export function TriggerNode({ data, selected }: NodeProps<FlowNode>) {
  return (
    <NodeShell kind="trigger" selected={selected} invalid={data.invalid} error={data.error}>
      {/* Reversed-out band: the trigger is not a step, and looking like one was
          the single most confusing thing about the old card. */}
      <div className="flex items-center justify-between gap-2 bg-foreground py-2 pl-3.5 pr-3">
        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-black uppercase tracking-[0.08em] text-background">
          <RiPulseLine className="size-3.5" /> Trigger
        </span>
        {data.triggerKind ? <span className="truncate text-[11px] text-background/70">{data.triggerKind}</span> : null}
      </div>
      <div className="py-2.5 pl-3.5 pr-3">
        <div className="truncate text-[13px] font-bold text-foreground">{data.triggerLabel ?? "Entry point"}</div>
        {data.triggerSub ? <div className="mt-[3px] truncate text-[11.5px] text-muted-foreground">{data.triggerSub}</div> : null}
      </div>
      <Handle type="source" position={Position.Bottom} className={cn(handleCls, "!bg-primary")} />
    </NodeShell>
  );
}

export function StepNode({ data, selected, type }: NodeProps<FlowNode>) {
  const kind = type as StepKind;
  const Icon = STEP_ICONS[kind];
  const approvalFirst = Boolean(data.approvalFirst);
  const body = bodyLine(data.step);
  const waiting = data.stats?.pendingApproval ?? 0;
  return (
    <NodeShell kind={kind} selected={selected} invalid={data.invalid} error={data.error}>
      <NodeHeader
        icon={Icon}
        label={approvalFirst && kind === "send_message" ? "Send message · approval-first" : STEP_LABELS[kind]}
        kind={kind}
        config={headerConfig(data.step, data.templateName)}
        pill={
          waiting > 0
            ? { value: String(waiting), label: "waiting", title: "Waiting for a person before these send." }
            : null
        }
      />
      {body ? <div className="truncate pb-2.5 pl-3.5 pr-3 text-[11.5px] text-muted-foreground">{body}</div> : null}
      <CounterRow stats={data.stats} kind={kind} approvalFirst={approvalFirst} />
      <Handle type="target" position={Position.Top} className={handleCls} />
      <Handle type="source" position={Position.Bottom} className={cn(handleCls, kindStyle(kind).handle)} />
    </NodeShell>
  );
}

/** Two-branch node used for both conditions and A/B splits (same true/false
 * handle plumbing). The footer names where each branch GOES, read off the live
 * graph; only a split can also say how many went there. */
function BranchNode({ data, selected, kind }: NodeProps<FlowNode> & { kind: "condition" | "split" }) {
  const Icon = STEP_ICONS[kind];
  const stats = data.stats;
  const footer = branchFooter({
    kind,
    counts: stats ?? EMPTY_COUNTS,
    yesTarget: data.yesTarget ?? null,
    noTarget: data.noTarget ?? null,
  });
  const body = bodyLine(data.step);
  const waitingHere = stats?.waitingHere ?? 0;
  return (
    <NodeShell kind={kind} selected={selected} invalid={data.invalid} error={data.error}>
      <NodeHeader
        icon={Icon}
        label={STEP_LABELS[kind]}
        kind={kind}
        config={headerConfig(data.step, null)}
        pill={
          waitingHere > 0
            ? {
                value: waitingHere.toLocaleString("en-GB"),
                label: "waiting here",
                title: "Enrollments parked on this branch right now.",
              }
            : null
        }
      />
      {body ? <div className="truncate pb-2.5 pl-3.5 pr-3 text-[12px] font-medium text-foreground">{body}</div> : null}
      <div className="border-t" title={footer.note}>
        <div className="grid grid-cols-2">
          <div className="border-r py-2 pl-3.5 pr-2">
            <div className="truncate text-[11px] font-black text-delta-up" title={footer.yes.label}>
              {footer.yes.label}
            </div>
            {footer.yes.value ? (
              <div className="mt-[1px] text-[12px] font-black tabular-nums text-foreground">{footer.yes.value}</div>
            ) : null}
          </div>
          <div className="py-2 pl-3 pr-3">
            <div className="truncate text-[11px] font-black text-amber-600 dark:text-amber-400" title={footer.no.label}>
              {footer.no.label}
            </div>
            {footer.no.value ? (
              <div className="mt-[1px] text-[12px] font-black tabular-nums text-foreground">{footer.no.value}</div>
            ) : null}
          </div>
        </div>
        {/* Said once, quietly, instead of an apology in each cell. */}
        {footer.shortNote ? (
          <div className="px-3.5 pb-2 text-[11px] text-muted-foreground">{footer.shortNote}</div>
        ) : null}
      </div>
      {/* No counter row: a branch produces no sends, and its only counter —
          who is parked here — is already the header pill. */}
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
