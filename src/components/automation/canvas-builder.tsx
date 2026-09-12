"use client";

/**
 * Visual canvas automation builder (React Flow v12).
 *
 * The canvas graph is the editor's source of truth: nodes/edges live in
 * local state, are validated live with validateCanvas, and are saved via
 * PATCH {canvas} — the server compiles the graph to executable steps.
 * Saving from the linear Sequence tab nulls the canvas (fallback path).
 */
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  applyNodeChanges,
  applyEdgeChanges,
  useReactFlow,
  useViewport,
  type Edge,
  type EdgeTypes,
  type NodeChange,
  type EdgeChange,
  type Connection,
  type IsValidConnection,
  type OnSelectionChangeParams,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "../../styles/react-flow-theme.css";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import {
  RiAddLine,
  RiAlertLine,
  RiArrowLeftLine,
  RiCheckboxCircleLine,
  RiDeleteBinLine,
  RiErrorWarningLine,
  RiFlaskLine,
  RiLoader4Line,
  RiLockLine,
  RiMagicLine,
  RiPauseCircleLine,
  RiPulseLine,
  RiPencilLine,
  RiSaveLine,
} from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { Chip, StatusDot } from "@/components/briefing/chips";
import { StatInline } from "@/components/briefing/primitives";
import { StepFields, STEP_ICONS } from "./step-card";
import { STEP_PICKER, newStep } from "./defaults";
import { nodeTypes, type CanvasNodeData, type FlowNode, type NodeStats } from "./nodes";
import { InsertEdge } from "./insert-edge";
import { TestRunDialog } from "./test-run-dialog";
import { BuilderInspector } from "./builder-inspector";
import { validateCanvas, linearToCanvas, compileCanvas } from "@/lib/automation/graph";
import { toFlow, toCanvas, autoLayout } from "@/lib/automation/canvas-layout";
import {
  flowStats,
  flowStatus,
  lockNotice,
  triggerHeadline,
  triggerKindLabel,
  triggerSubline,
} from "@/lib/automation/builder-copy";
import {
  STEP_LABELS,
  type AutomationCanvas,
  type AutomationStep,
  type AutomationTrigger,
  type StepKind,
} from "@/lib/automation/types";
import type { Automation, MessageTemplateRow } from "@/db/schema";
import type { PendingActionView } from "@/lib/automation/store";
import type { AutomationStepStats } from "@/lib/automation/stats";

const uid = () => `n-${Math.random().toString(36).slice(2, 10)}`;

/** Vertical gap between two node levels. Mirrors autoLayout's V_STEP so a
 * hand-placed step lands where Tidy would have put it. */
const V_STEP = 200;

/** All edges use one custom type so they can carry the inline "+" insert control
 * and draw their own branch labels. */
const edgeTypes: EdgeTypes = { insertable: InsertEdge };

/* Branch/edge + minimap colours — concrete hex so the SVG arrow markers render
 * identically on light and dark. Emerald = Yes/A, rose = No/B. */
const EDGE_YES = "#10b981";
const EDGE_NO = "#f43f5e";
const EDGE_DEFAULT = "#94a3b8";
const MINIMAP_COLOR: Record<string, string> = {
  trigger: "#475569",
  send_message: "#0ea5e9",
  wait: "#f59e0b",
  condition: "#8b5cf6",
  split: "#6366f1",
  add_tag: "#10b981",
  create_task: "#f97316",
};

/** Panels the builder can ask its shell to open over the canvas. */
export type BuilderPanelId = "sequence" | "approvals" | "enrollments";

export interface CanvasBuilderProps {
  automation: Automation;
  templates: MessageTemplateRow[];
  /** Live name (the shell owns it, because rename is optimistic there). */
  name?: string;
  /** Segments, so the trigger node can name the one it watches instead of
   * printing "Segment #12" at a reader. */
  segments?: { id: number; name: string }[];
  /** nodeId → live counters, overlaid on each node card. */
  stats?: Record<string, NodeStats>;
  /** Lifetime enrollment totals — the top bar's inline run and the rail's
   * "Currently in flow" card. */
  totals?: AutomationStepStats["totals"];
  /** Attributed revenue, PRE-FORMATTED on the server in the store's currency. */
  attributedRevenue?: string | null;
  /** Drafts waiting on a person, oldest first. */
  approvals?: PendingActionView[];
  /** Active enrollments exist — existing steps can't be reordered/removed (the
   * server enforces this too; the UI just surfaces it up front). */
  locked?: boolean;
  /** Fill the parent height (the full-screen /automation/[id]/build route) with a
   * richer toolbar (analytics toggle, test run, activate). Default = contained card. */
  fullHeight?: boolean;
  /** View-only preview: no editing, no rail, no toolbar. */
  readOnly?: boolean;
  /** Extra controls for the toolbar's right-hand group, before Save — the
   * shell's overflow menu (Sequence / Approvals / Enrollments / Rename). */
  toolbarExtra?: ReactNode;
  /** Ask the shell to open one of its modals. The rail's "Enrollments & goal"
   * link is the only door to the conversion goal, the exit rule and the
   * frequency-cap exemption, so this is load-bearing, not a convenience. */
  onOpenPanel?: (panel: BuilderPanelId) => void;
}

export function CanvasBuilder(props: CanvasBuilderProps) {
  return (
    <ReactFlowProvider>
      <CanvasBuilderInner {...props} />
    </ReactFlowProvider>
  );
}

const NO_APPROVALS: PendingActionView[] = [];

function CanvasBuilderInner({
  automation,
  templates,
  name,
  segments,
  stats,
  totals,
  attributedRevenue = null,
  approvals = NO_APPROVALS,
  locked = false,
  fullHeight = false,
  readOnly = false,
  toolbarExtra,
  onOpenPanel,
}: CanvasBuilderProps) {
  const router = useRouter();
  const trigger = automation.trigger as AutomationTrigger;
  /** The flow drafts every send for a person (automations.autoSend === false). */
  const approvalFirst = !automation.autoSend;
  const { fitView } = useReactFlow();
  const wrapperRef = useRef<HTMLDivElement>(null);

  const initial = useMemo(
    () => toFlow((automation.canvas as AutomationCanvas | null) ?? linearToCanvas((automation.steps as AutomationStep[]) ?? [])),
    // Initial state only — later edits live in local state until saved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [nodes, setNodes] = useState<FlowNode[]>(initial.nodes);
  const [edges, setEdges] = useState<Edge[]>(initial.edges);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, startSave] = useTransition();
  const [showAnalytics, setShowAnalytics] = useState(true);
  const [testOpen, setTestOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [enabled, setEnabled] = useState(automation.enabled);
  const [toggling, startToggle] = useTransition();

  const hasStats = Boolean(stats && Object.keys(stats).length);
  const effectiveStats = showAnalytics ? stats : undefined;

  // Refs so the edge "+" insert handler always sees the latest graph without
  // recomputing every edge object on each node-drag frame.
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const edgesRef = useRef(edges);
  edgesRef.current = edges;

  // Nodes that existed in the saved canvas — the append-only lock (active
  // enrollments) forbids removing these; freshly-added nodes stay removable.
  const initialIds = useMemo(() => new Set(initial.nodes.map((n) => n.id)), [initial]);

  /* ---------------- Live validation ---------------- */

  const canvas = useMemo(() => toCanvas(nodes, edges), [nodes, edges]);
  const errors = useMemo(() => validateCanvas(canvas), [canvas]);
  const errorNodeIds = useMemo(
    () => new Set(errors.map((e) => e.nodeId).filter((v): v is string => Boolean(v))),
    [errors],
  );
  const errorMsgByNode = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of errors) if (e.nodeId && !m.has(e.nodeId)) m.set(e.nodeId, e.message);
    return m;
  }, [errors]);

  /** Steps not reachable from the trigger (allowed, but never run). */
  const unreachableCount = useMemo(() => {
    const entry = nodes.find((n) => n.type === "trigger");
    if (!entry) return 0;
    const out = new Map<string, string[]>();
    for (const e of edges) out.set(e.source, [...(out.get(e.source) ?? []), e.target]);
    const seen = new Set([entry.id]);
    const queue = [entry.id];
    while (queue.length) {
      const id = queue.pop()!;
      for (const t of out.get(id) ?? []) if (!seen.has(t)) { seen.add(t); queue.push(t); }
    }
    return nodes.filter((n) => !seen.has(n.id)).length;
  }, [nodes, edges]);

  /* -------- Derived render props (labels, counters, error rings) -------- */

  /** The segment the trigger watches, by name. `triggerSummary()` can only say
   * "Segment #12", which names a row id at a reader. */
  const segmentName = useMemo(() => {
    if (trigger.type !== "segment" || !trigger.segmentId) return null;
    return segments?.find((sg) => sg.id === trigger.segmentId)?.name ?? null;
  }, [trigger, segments]);

  /** SendMessageStep.templateKey is the template's row id as a string (see
   * step-card's picker) — there is no separate key column. */
  const templateNameByKey = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of templates) m.set(String(t.id), t.name);
    return m;
  }, [templates]);

  /** Human label per node, so a branch footer can name where each path GOES. */
  const labelById = useMemo(() => {
    const m = new Map<string, string>();
    for (const n of nodes) m.set(n.id, n.type === "trigger" ? "Trigger" : STEP_LABELS[n.type as StepKind]);
    return m;
  }, [nodes]);

  /** true/false handle targets, read off the live graph so the footer copy stays
   * true the moment someone re-wires a branch. */
  const branchTargets = useMemo(() => {
    const m = new Map<string, { yes: string | null; no: string | null }>();
    for (const e of edges) {
      if (e.sourceHandle !== "true" && e.sourceHandle !== "false") continue;
      const cur = m.get(e.source) ?? { yes: null, no: null };
      const label = labelById.get(e.target) ?? null;
      if (e.sourceHandle === "true") cur.yes = label;
      else cur.no = label;
      m.set(e.source, cur);
    }
    return m;
  }, [edges, labelById]);

  // React Flow re-renders a node whenever its `data` identity changes, and this
  // map rebuilds on every drag frame — so hand back the PREVIOUS object when
  // nothing in it actually moved, or dragging one node repaints all of them.
  const dataCache = useRef(new Map<string, CanvasNodeData>());
  const stableData = useCallback((id: string, next: CanvasNodeData): CanvasNodeData => {
    const prev = dataCache.current.get(id);
    if (prev) {
      const keys = Object.keys(next) as (keyof CanvasNodeData)[];
      const prevKeys = Object.keys(prev);
      if (keys.length === prevKeys.length && keys.every((k) => prev[k] === next[k])) return prev;
    }
    dataCache.current.set(id, next);
    return next;
  }, []);

  const rfNodes = useMemo(
    () =>
      nodes.map((n) => {
        const isTrigger = n.type === "trigger";
        const invalid = errorNodeIds.has(n.id) || undefined;
        const nodeStats = effectiveStats?.[n.id];
        const lockedExisting = locked && initialIds.has(n.id);
        const step = n.data.step;
        const branch = branchTargets.get(n.id);
        const data: CanvasNodeData = {
          step,
          invalid,
          error: errorMsgByNode.get(n.id),
          stats: nodeStats,
          approvalFirst,
          templateName:
            step?.kind === "send_message" && step.templateKey
              ? (templateNameByKey.get(step.templateKey) ?? null)
              : null,
          yesTarget: branch?.yes ?? null,
          noTarget: branch?.no ?? null,
          ...(isTrigger
            ? {
                triggerLabel: triggerHeadline(trigger, segmentName),
                triggerKind: triggerKindLabel(trigger),
                triggerSub: triggerSubline(trigger, totals?.enrolled ?? 0),
              }
            : {}),
        };
        return { ...n, deletable: !isTrigger && !lockedExisting, data: stableData(n.id, data) };
      }),
    [
      nodes,
      errorNodeIds,
      errorMsgByNode,
      trigger,
      segmentName,
      effectiveStats,
      locked,
      initialIds,
      approvalFirst,
      templateNameByKey,
      branchTargets,
      totals,
      stableData,
    ],
  );

  const nodeTypeById = useMemo(() => new Map(nodes.map((n) => [n.id, n.type])), [nodes]);

  /** Splice a new step onto an edge: source → new → target, keeping the source's
   * branch handle. A branch node inserted mid-flow keeps its "true" path to the
   * old target (its "false" path ends). Reads live graph via refs. */
  const insertStep = useCallback((edgeId: string, kind: StepKind) => {
    const edge = edgesRef.current.find((e) => e.id === edgeId);
    if (!edge) return;
    const src = nodesRef.current.find((n) => n.id === edge.source);
    const tgt = nodesRef.current.find((n) => n.id === edge.target);
    const newId = uid();
    const x = src && tgt ? Math.round((src.position.x + tgt.position.x) / 16) * 8 : src?.position.x ?? 0;
    const y = src && tgt ? Math.round((src.position.y + tgt.position.y) / 16) * 8 : (src?.position.y ?? 0) + V_STEP;
    setNodes((nds) => [
      ...nds.map((n) => ({ ...n, selected: false })),
      { id: newId, type: kind, position: { x, y }, data: { step: newStep(kind) }, selected: true },
    ]);
    const outHandle = kind === "condition" || kind === "split" ? "true" : undefined;
    setEdges((es) => [
      ...es.filter((e) => e.id !== edgeId),
      { id: uid(), source: edge.source, target: newId, sourceHandle: edge.sourceHandle },
      { id: uid(), source: newId, target: edge.target, sourceHandle: outHandle },
    ]);
    setSelectedId(newId);
    setDirty(true);
  }, []);

  // Insert is offered only when editing an unlocked automation (inserting between
  // two existing steps reorders them, which the append-only lock forbids).
  const canInsert = !readOnly && !locked;

  const rfEdges = useMemo(
    () =>
      edges.map((e) => {
        const branch = e.sourceHandle === "true" || e.sourceHandle === "false";
        if (!branch) {
          return {
            ...e,
            type: "insertable",
            markerEnd: { type: MarkerType.ArrowClosed, color: EDGE_DEFAULT, width: 18, height: 18 },
            style: { stroke: EDGE_DEFAULT, strokeWidth: 1.75 },
            data: { insertable: canInsert, onPick: insertStep },
          };
        }
        const yes = e.sourceHandle === "true";
        const isSplit = nodeTypeById.get(e.source) === "split";
        const color = yes ? EDGE_YES : EDGE_NO;
        return {
          ...e,
          type: "insertable",
          markerEnd: { type: MarkerType.ArrowClosed, color, width: 18, height: 18 },
          style: { stroke: color, strokeWidth: 1.75, ...(yes ? {} : { strokeDasharray: "6 4" }) },
          data: {
            insertable: canInsert,
            onPick: insertStep,
            branchLabel: isSplit ? (yes ? "A" : "B") : yes ? "Yes" : "No",
            branchColor: color,
          },
        };
      }),
    // insertStep is a stable closure over refs/state setters; safe to omit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [edges, nodeTypeById, canInsert],
  );

  /* ---------------- Graph mutations ---------------- */

  const onNodesChange = useCallback(
    (changes: NodeChange<FlowNode>[]) => {
      const triggerId = nodes.find((n) => n.type === "trigger")?.id;
      // The trigger is the fixed entry point; the append-only lock also protects
      // existing steps from removal while enrollments are running.
      const allowed = changes.filter((c) => {
        if (c.type !== "remove") return true;
        if (c.id === triggerId) return false;
        if (locked && initialIds.has(c.id)) return false;
        return true;
      });
      if (changes.some((c) => c.type === "remove" && c.id !== triggerId && locked && initialIds.has(c.id))) {
        toast.error("Active enrollments — existing steps can't be removed until they finish.");
      }
      const removedIds = allowed.filter((c) => c.type === "remove").map((c) => c.id);
      if (removedIds.length) {
        setEdges((es) => es.filter((e) => !removedIds.includes(e.source) && !removedIds.includes(e.target)));
        setSelectedId((cur) => (cur && removedIds.includes(cur) ? null : cur));
      }
      if (allowed.some((c) => c.type === "position" || c.type === "remove" || c.type === "add")) setDirty(true);
      setNodes((nds) => applyNodeChanges(allowed, nds));
    },
    [nodes, locked, initialIds],
  );

  const onEdgesChange = useCallback((changes: EdgeChange<Edge>[]) => {
    if (changes.some((c) => c.type === "remove" || c.type === "add")) setDirty(true);
    setEdges((es) => applyEdgeChanges(changes, es));
  }, []);

  /** Re-routing with one drag: a new connection REPLACES any existing edge
   * leaving the same source (same handle for condition branches). */
  const onConnect = useCallback(
    (connection: Connection) => {
      const source = nodes.find((n) => n.id === connection.source);
      const target = nodes.find((n) => n.id === connection.target);
      if (!source || !target || target.type === "trigger" || source.id === target.id) return;
      // Conditions and splits both branch via true/false handles; every other
      // node has a single outgoing edge.
      const isBranch = source.type === "condition" || source.type === "split";
      const handle = isBranch ? (connection.sourceHandle === "false" ? "false" : "true") : undefined;
      setEdges((es) => [
        ...es.filter((e) => (e.source !== source.id ? true : isBranch ? e.sourceHandle !== handle : false)),
        { id: uid(), source: source.id, target: target.id, sourceHandle: handle },
      ]);
      setDirty(true);
    },
    [nodes],
  );

  const isValidConnection: IsValidConnection = useCallback(
    (conn) => {
      if (conn.source === conn.target) return false;
      const target = nodes.find((n) => n.id === conn.target);
      return Boolean(target) && target!.type !== "trigger";
    },
    [nodes],
  );

  const onSelectionChange = useCallback((params: OnSelectionChangeParams<FlowNode, Edge>) => {
    setSelectedId(params.nodes[0]?.id ?? null);
  }, []);

  function addStep(kind: StepKind) {
    // Place the new node just below the selected node (or the trigger), and wire
    // it up automatically when the anchor is a single-out node with a free slot —
    // the common "add the next step" case. Nudge sideways to avoid an exact stack.
    const anchor = (selectedId && nodes.find((n) => n.id === selectedId)) || nodes.find((n) => n.type === "trigger") || null;
    const base = anchor ? anchor.position : { x: 0, y: 0 };
    let x = base.x;
    const y = base.y + V_STEP;
    while (nodes.some((n) => Math.abs(n.position.x - x) < 40 && Math.abs(n.position.y - y) < 40)) x += 80;
    const id = uid();
    setNodes((nds) => [
      ...nds.map((n) => ({ ...n, selected: false })),
      {
        id,
        type: kind,
        position: { x: Math.round(x / 8) * 8, y: Math.round(y / 8) * 8 },
        data: { step: newStep(kind) },
        selected: true,
      },
    ]);
    if (anchor && anchor.type !== "condition" && anchor.type !== "split" && !edges.some((e) => e.source === anchor.id)) {
      setEdges((es) => [...es, { id: uid(), source: anchor.id, target: id }]);
    }
    setSelectedId(id);
    setDirty(true);
  }

  /** Auto-arrange the graph into a clean top-down tree, then frame it. */
  function tidy() {
    const pos = autoLayout(nodes, edges);
    const moved = nodes.some((n) => {
      const p = pos.get(n.id);
      return p && (p.x !== n.position.x || p.y !== n.position.y);
    });
    if (moved) {
      setNodes((nds) => nds.map((n) => ({ ...n, position: pos.get(n.id) ?? n.position })));
      setDirty(true);
    }
    setTimeout(() => fitView({ padding: 0.2, duration: 300, maxZoom: 1 }), 0);
  }

  function updateStep(id: string, step: AutomationStep) {
    setNodes((nds) => nds.map((n) => (n.id === id ? { ...n, data: { ...n.data, step } } : n)));
    setDirty(true);
  }

  function deleteNode(id: string) {
    if (locked && initialIds.has(id)) {
      toast.error("Active enrollments — existing steps can't be removed until they finish.");
      return;
    }
    setNodes((nds) => nds.filter((n) => n.id !== id));
    setEdges((es) => es.filter((e) => e.source !== id && e.target !== id));
    setSelectedId((cur) => (cur === id ? null : cur));
    setDirty(true);
  }

  /** Email the selected send-message step to the current user. Keyed by the
   * saved step index (compiled from the on-screen canvas), so it must be saved
   * first — the test route re-renders from the persisted steps. */
  async function sendStepTest(nodeId: string) {
    if (dirty) {
      toast.error("Save the canvas first, then send a test.");
      return;
    }
    const stepIndex = compileCanvas(canvas).order.indexOf(nodeId);
    if (stepIndex < 0) {
      toast.error("Connect this step to the trigger first.");
      return;
    }
    const res = await fetch(`/api/automations/${automation.id}/test-step`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stepIndex }),
    });
    const d = (await res.json().catch(() => ({}))) as { error?: string; to?: string };
    if (res.ok) toast.success(`Test sent to ${d.to}`);
    else toast.error(d.error ?? "Test send failed");
  }

  /* ---------------- Save ---------------- */

  function save() {
    const errs = validateCanvas(canvas);
    if (errs.length) {
      toast.error(errs[0].message);
      return;
    }
    startSave(async () => {
      const res = await fetch(`/api/automations/${automation.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ canvas }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.ok) {
        toast.success("Canvas saved");
        setDirty(false);
        router.refresh();
      } else {
        toast.error(data.error ?? "Save failed");
      }
    });
  }

  /* ---------------- Activate / review ---------------- */

  function onActivateChange(next: boolean) {
    if (next) {
      if (dirty) return void toast.error("Save the canvas before activating.");
      if (errors.length) return void toast.error("Fix the flow errors before activating.");
      setReviewOpen(true);
      return;
    }
    patchEnabled(false);
  }

  function patchEnabled(next: boolean) {
    startToggle(async () => {
      const res = await fetch(`/api/automations/${automation.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.ok) {
        setEnabled(next);
        setReviewOpen(false);
        toast.success(next ? "Automation activated" : "Automation turned off");
        router.refresh();
      } else {
        toast.error(d.error ?? "Update failed");
      }
    });
  }

  const stepCount = nodes.filter((n) => n.type !== "trigger").length;

  /* ---------------- Render ---------------- */

  const selectedNode = selectedId ? nodes.find((n) => n.id === selectedId) : undefined;
  const selectedLocked = Boolean(selectedNode && locked && initialIds.has(selectedNode.id));

  // Narrated strings, all from the pure copy module (ADR 0016) — this component
  // decides nothing about what a number means.
  const flowName = (name ?? automation.name).trim() || "Untitled automation";
  const status = flowStatus(enabled);
  const statRun = flowStats({
    enrolled: totals?.enrolled ?? 0,
    completed: totals?.completed ?? 0,
    attributedRevenue,
  });
  // Only a locked flow gets the banner, and it never invents a count.
  const lock = locked ? lockNotice(totals?.active ?? null) : null;

  return (
    <div
      className={cn(
        "flex flex-col bg-card",
        fullHeight ? "h-full min-h-0" : "animate-rise overflow-hidden rounded-lg border",
      )}
    >
      {readOnly ? (
        /* Detail-page preview: view-only, with a jump into the full-screen builder. */
        <div className="flex flex-wrap items-center gap-3 border-b p-3">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {errors.length > 0 ? (
              <>
                <RiErrorWarningLine className="size-3.5 text-red-500" /> {errors[0].message}
              </>
            ) : (
              <>
                <RiCheckboxCircleLine className="size-3.5" /> {stepCount} step{stepCount === 1 ? "" : "s"} · flow is valid
              </>
            )}
          </span>
          <Button size="sm" className="ml-auto gap-1.5" render={<Link href={`/automation/${automation.id}/build`} />}>
            <RiPencilLine className="size-4" /> Open builder
          </Button>
        </div>
      ) : (
        /* Builder bar: identity on the left, lifetime numbers and the two
           decisions on the right. The step palette moved to the canvas "+" —
           six outline buttons for steps you add rarely were crowding out the
           numbers that say whether the flow is working. */
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Link
              href="/automation"
              className="inline-flex shrink-0 items-center gap-1 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground"
            >
              <RiArrowLeftLine className="size-3.5" /> Exit
            </Link>
            <span className="h-4 w-px shrink-0 bg-border" />
            <span className="truncate text-[14px] font-black text-foreground">{flowName}</span>
            <Chip tone={status.tone} dot why={status.title} className="shrink-0">
              {status.label}
            </Chip>
            {errors.length === 0 && unreachableCount === 0 ? (
              <span className="hidden items-center gap-1.5 text-[11.5px] text-muted-foreground sm:inline-flex">
                <StatusDot tone="ok" /> {stepCount} step{stepCount === 1 ? "" : "s"} · valid
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {statRun.items.length > 0 ? (
              <StatInline items={statRun.items} className="mr-1" />
            ) : (
              <span className="mr-1 text-[12px] text-muted-foreground" title="No contact has ever been enrolled in this flow.">
                {statRun.note}
              </span>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              title="Auto-arrange the flow into a clean top-down tree"
              aria-label="Tidy the flow"
              onClick={tidy}
              disabled={nodes.length < 2}
            >
              <RiMagicLine className="size-3.5" />
            </Button>
            {fullHeight && hasStats ? (
              <Button
                variant={showAnalytics ? "secondary" : "ghost"}
                size="icon-sm"
                title={showAnalytics ? "Hide the per-step counters" : "Show what each step has done"}
                aria-label="Toggle per-step counters"
                aria-pressed={showAnalytics}
                onClick={() => setShowAnalytics((v) => !v)}
              >
                <RiPulseLine className="size-3.5" />
              </Button>
            ) : null}
            {fullHeight ? (
              <Button
                variant="ghost"
                size="icon-sm"
                title="Walk a real contact through the flow without sending anything"
                aria-label="Test run"
                onClick={() => setTestOpen(true)}
              >
                <RiFlaskLine className="size-3.5" />
              </Button>
            ) : null}
            {toolbarExtra}
            {fullHeight ? (
              <Button
                variant={enabled ? "outline" : "default"}
                size="sm"
                className="gap-1.5"
                disabled={toggling}
                title={enabled ? "Stop enrolling and stop running steps" : "Review the flow, then start enrolling"}
                onClick={() => onActivateChange(!enabled)}
              >
                {toggling ? (
                  <RiLoader4Line className="size-3.5 animate-spin" />
                ) : enabled ? (
                  <RiPauseCircleLine className="size-3.5" />
                ) : (
                  <RiCheckboxCircleLine className="size-3.5" />
                )}
                {enabled ? "Pause flow" : "Activate"}
              </Button>
            ) : null}
            {/* Save stays LIVE while the flow is: the server permits appending
                steps to a running automation and refuses only reorders and
                removals, so a dead Save would be stricter than the engine. */}
            <Button
              size="sm"
              className="relative gap-1.5"
              onClick={save}
              disabled={saving || errors.length > 0}
              title={
                errors.length > 0
                  ? errors[0].message
                  : locked
                    ? "Saves while contacts are mid-flow: new steps at the end are accepted, reorders and removals are refused."
                    : "Save the flow"
              }
            >
              <RiSaveLine className="size-4" /> Save
              {dirty ? <span className="absolute -right-1 -top-1 size-2.5 rounded-full bg-amber-500 ring-2 ring-card" title="Unsaved changes" /> : null}
            </Button>
          </div>
        </div>
      )}

      {/* One strip under the bar for whatever is standing in the way: first what
          is broken, then what is locked. Both can be true at once. */}
      {!readOnly && errors.length > 0 ? (
        <div className="flex items-center gap-2 border-b bg-rose-500/10 px-4 py-2 text-[12.5px] text-rose-700 dark:text-rose-400">
          <RiErrorWarningLine className="size-3.5 shrink-0" />
          <span>{errors[0].message}</span>
        </div>
      ) : !readOnly && unreachableCount > 0 ? (
        <div className="flex items-center gap-2 border-b bg-amber-500/10 px-4 py-2 text-[12.5px] text-amber-700 dark:text-amber-400">
          <RiAlertLine className="size-3.5 shrink-0" />
          <span>
            {unreachableCount} step{unreachableCount === 1 ? " isn't" : "s aren't"} connected to the trigger and won&apos;t run.
          </span>
        </div>
      ) : null}

      {lock && !readOnly ? (
        <div className="flex items-start gap-2 border-b bg-amber-500/10 px-4 py-2 text-[12.5px] text-amber-700 dark:text-amber-400">
          <RiLockLine className="mt-[3px] size-3.5 shrink-0" />
          <span>
            <span className="font-black">Editing is partly locked: {lock.lead}</span>{" "}
            <span className="text-amber-700/85 dark:text-amber-400/85">{lock.rest}</span>
          </span>
        </div>
      ) : null}

      {/* Canvas + inspector rail. The rail is always mounted, not opened by a
          selection: the two things it carries below the step editor — the
          approval queue and who is standing inside the flow — are what a person
          opening a LIVE automation came for, and they used to live behind an
          overflow menu. Below lg the rail stacks under the canvas. */}
      <div
        className={cn(
          "flex min-h-0 flex-col lg:flex-row",
          fullHeight ? "flex-1 overflow-y-auto lg:overflow-hidden" : "h-[clamp(420px,60vh,620px)]",
        )}
      >
        <div ref={wrapperRef} className="relative min-h-[360px] min-w-0 flex-1">
          <ReactFlow
            nodes={rfNodes}
            edges={rfEdges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            isValidConnection={isValidConnection}
            onSelectionChange={onSelectionChange}
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            elementsSelectable={!readOnly}
            colorMode="light"
            fitView
            fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
            snapToGrid
            snapGrid={[8, 8]}
            minZoom={0.25}
            maxZoom={1.75}
            deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
            // Always a light drawing surface (white canvas + grey dots), even when
            // the app is in dark mode — the canvas reads as a whiteboard, not a
            // dark editor. Node cards + side panel keep the app theme.
            className="roveki-flow !bg-white"
          >
            <Background variant={BackgroundVariant.Dots} gap={16} size={1} color="#cbd5e1" />
            <Controls showInteractive={false} position="bottom-left" />
            {/* Top-right, not bottom-right: the "+" owns that corner now. */}
            <MiniMap
              pannable
              position="top-right"
              className="!h-20 !w-32"
              nodeColor={(n) => MINIMAP_COLOR[(n.type ?? "send_message") as string] ?? EDGE_DEFAULT}
              nodeStrokeWidth={0}
            />
          </ReactFlow>
          <ZoomReadout />
          {!readOnly ? <AddStepButton onPick={addStep} /> : null}
        </div>

        {!readOnly ? (
          <aside className="w-full shrink-0 overflow-y-auto border-t bg-muted/40 lg:w-[300px] lg:border-l lg:border-t-0">
            <BuilderInspector
              title={selectedNode ? (selectedNode.type === "trigger" ? "Trigger" : STEP_LABELS[selectedNode.type as StepKind]) : null}
              approvals={approvals}
              approvalFirst={approvalFirst}
              onOpenApprovals={() => onOpenPanel?.("approvals")}
              onOpenEnrollments={() => onOpenPanel?.("enrollments")}
              inFlow={{
                waiting: totals?.active ?? 0,
                awaitingApproval: approvals.length,
                completed: totals?.completed ?? 0,
                goalMet: totals?.goalMet ?? 0,
                conversionRate: totals?.conversionRate ?? null,
                hasGoal: Boolean(automation.goal),
              }}
              headerAction={
                selectedNode && selectedNode.type !== "trigger" && !selectedLocked ? (
                  <button
                    type="button"
                    onClick={() => deleteNode(selectedNode.id)}
                    className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    title="Delete this step"
                    aria-label="Delete this step"
                  >
                    <RiDeleteBinLine className="size-3.5" />
                  </button>
                ) : null
              }
            >
              {selectedNode ? (
                <div className="space-y-3">
                  {selectedNode.type === "trigger" ? (
                    <>
                      <p className="text-[12.5px] font-bold text-foreground">{triggerHeadline(trigger, segmentName)}</p>
                      <p className="text-[11.5px] leading-[1.5] text-muted-foreground">
                        {triggerSubline(trigger, totals?.enrolled ?? 0)}. On the canvas the trigger is read-only — it is
                        edited in the step list.
                      </p>
                      {onOpenPanel ? (
                        <Button variant="outline" size="sm" className="gap-1.5" onClick={() => onOpenPanel("sequence")}>
                          <RiPencilLine className="size-3.5" /> Edit the trigger
                        </Button>
                      ) : null}
                    </>
                  ) : selectedNode.data.step ? (
                    <>
                      <StepFields
                        step={selectedNode.data.step}
                        templates={templates}
                        onChange={(st) => updateStep(selectedNode.id, st)}
                        stacked
                        showConditionFalse={false}
                        onTestSend={selectedNode.data.step.kind === "send_message" ? () => sendStepTest(selectedNode.id) : undefined}
                        // The email designer needs the node persisted under its id
                        // and no unsaved graph changes (its save recompiles from the
                        // STORED canvas). Available even on locked flows — content
                        // edits ride the store's content lane, not the locked path.
                        designHref={
                          !dirty && initialIds.has(selectedNode.id)
                            ? `/automation/${automation.id}/design/${encodeURIComponent(selectedNode.id)}`
                            : null
                        }
                        designHint={dirty || !initialIds.has(selectedNode.id) ? "Save the canvas first to open the email designer." : null}
                      />
                      {selectedLocked ? (
                        <p className="text-[11.5px] leading-[1.5] text-muted-foreground">
                          Contacts are mid-flow, so this step can&apos;t be removed — its position is the cursor they are
                          holding. Its content is still editable.
                        </p>
                      ) : null}
                      {selectedNode.type === "condition" ? (
                        <p className="text-[11.5px] leading-[1.5] text-muted-foreground">
                          Route the branches by dragging from the ✓ (yes) and ✗ (no) handles at the bottom of the node. A
                          branch with no edge ends the automation.
                        </p>
                      ) : null}
                      {selectedNode.type === "split" ? (
                        <p className="text-[11.5px] leading-[1.5] text-muted-foreground">
                          Drag from the A (green) and B (red) handles to the two paths you want to compare. Each contact is
                          assigned to one branch at random, consistently.
                        </p>
                      ) : null}
                    </>
                  ) : null}
                </div>
              ) : null}
            </BuilderInspector>
          </aside>
        ) : null}
      </div>

      {/* Dry-run a real contact through the flow (full-screen builder only). */}
      {fullHeight ? <TestRunDialog automationId={automation.id} open={testOpen} onClose={() => setTestOpen(false)} /> : null}

      {/* Review-before-activate summary. */}
      <Modal open={reviewOpen} onClose={() => !toggling && setReviewOpen(false)} size="md">
        <ModalHeader title="Review & activate" onClose={() => !toggling && setReviewOpen(false)} />
        <ModalBody className="space-y-3 text-sm">
          <p className="text-muted-foreground">Turning this on will start enrolling contacts. Quick check:</p>
          <ul className="space-y-1.5">
            <li className="flex justify-between gap-3">
              <span className="text-muted-foreground">Trigger</span>
              <span className="text-right font-medium">{triggerHeadline(trigger, segmentName)}</span>
            </li>
            <li className="flex justify-between gap-3">
              <span className="text-muted-foreground">Steps</span>
              <span className="font-medium">{stepCount}</span>
            </li>
            <li className="flex justify-between gap-3">
              <span className="text-muted-foreground">Conversion goal</span>
              <span className="font-medium">{automation.goal ? "Set" : "None"}</span>
            </li>
            <li className="flex justify-between gap-3">
              <span className="text-muted-foreground">Exit rule</span>
              <span className="font-medium">{automation.exitRule ? "Set" : "None"}</span>
            </li>
            <li className="flex justify-between gap-3">
              <span className="text-muted-foreground">Frequency cap</span>
              <span className="font-medium">{automation.capExempt ? "Ignored" : "Standard"}</span>
            </li>
            <li className="flex justify-between gap-3">
              <span className="text-muted-foreground">Sending</span>
              <span className="font-medium">{automation.autoSend ? "Automatic" : "Approval-first"}</span>
            </li>
          </ul>
          {unreachableCount > 0 ? (
            <p className="rounded-md bg-amber-500/10 px-2.5 py-2 text-xs text-amber-700 dark:text-amber-400">
              {unreachableCount} step{unreachableCount === 1 ? " isn't" : "s aren't"} connected to the trigger and won&apos;t run.
            </p>
          ) : null}
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" onClick={() => setReviewOpen(false)} disabled={toggling}>
            Cancel
          </Button>
          <Button onClick={() => patchEnabled(true)} disabled={toggling}>
            {toggling ? <RiLoader4Line className="size-4 animate-spin" /> : <RiCheckboxCircleLine className="size-4" />}
            Activate
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Canvas chrome                                                       */
/* ------------------------------------------------------------------ */

/**
 * Bottom-left zoom readout. Its own component so React Flow's viewport — which
 * changes on every pan and zoom frame — re-renders twelve characters instead of
 * the whole builder.
 */
function ZoomReadout() {
  const { zoom } = useViewport();
  return (
    <span
      className="pointer-events-none absolute bottom-3 left-[52px] z-10 rounded-[6px] border bg-card px-2.5 py-1 text-[11px] font-bold text-muted-foreground"
      title="Scroll to zoom, drag the background to pan"
    >
      Zoom {Math.round(zoom * 100)}% · drag to pan
    </span>
  );
}

/**
 * The "+" in the bottom-right corner. It opens STEP_PICKER — the same list the
 * toolbar palette used to show — so there is still exactly one vocabulary of
 * steps. It APPENDS; splicing a step between two existing ones stays on the
 * inline "+" that rides each edge (InsertEdge), which is the only control that
 * can express "here, in the middle".
 */
function AddStepButton({ onPick }: { onPick: (kind: StepKind) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="absolute bottom-3 right-3 z-10">
      {open ? (
        <div role="menu" className="absolute bottom-11 right-0 w-60 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg">
          <div className="px-2.5 py-1.5 text-[11px] font-black uppercase tracking-[0.07em] text-muted-foreground">Add step</div>
          {STEP_PICKER.map((sp) => {
            const Icon = STEP_ICONS[sp.kind];
            return (
              <button
                key={sp.kind}
                type="button"
                role="menuitem"
                title={sp.hint}
                onClick={() => {
                  setOpen(false);
                  onPick(sp.kind);
                }}
                className="flex w-full items-start gap-2 rounded-md px-2.5 py-1.5 text-left hover:bg-accent"
              >
                <Icon className="mt-[3px] size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-bold">{sp.label}</span>
                  <span className="block text-[11.5px] leading-[1.4] text-muted-foreground">{sp.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Add a step to the end of the flow"
        aria-label="Add a step"
        className="flex size-9 items-center justify-center rounded-[7px] bg-foreground text-background shadow-md transition-transform hover:scale-105"
      >
        <RiAddLine className="size-4" />
      </button>
    </div>
  );
}
