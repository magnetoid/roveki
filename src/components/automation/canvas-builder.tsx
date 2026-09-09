"use client";

/**
 * Visual canvas automation builder (React Flow v12).
 *
 * The canvas graph is the editor's source of truth: nodes/edges live in
 * local state, are validated live with validateCanvas, and are saved via
 * PATCH {canvas} — the server compiles the graph to executable steps.
 * Saving from the linear Sequence tab nulls the canvas (fallback path).
 */
import { useCallback, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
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
import { Switch } from "@/components/ui/switch";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import {
  RiAlertLine,
  RiCheckboxCircleLine,
  RiDeleteBinLine,
  RiErrorWarningLine,
  RiFlaskLine,
  RiLoader4Line,
  RiLockLine,
  RiMagicLine,
  RiPulseLine,
  RiPencilLine,
  RiSaveLine,
} from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { StepFields, STEP_ICONS } from "./step-card";
import { STEP_PICKER, newStep } from "./defaults";
import { nodeTypes, type FlowNode, type NodeStats } from "./nodes";
import { InsertEdge } from "./insert-edge";
import { TestRunDialog } from "./test-run-dialog";
import { validateCanvas, linearToCanvas, compileCanvas } from "@/lib/automation/graph";
import { toFlow, toCanvas, autoLayout } from "@/lib/automation/canvas-layout";
import {
  STEP_LABELS,
  triggerSummary,
  type AutomationCanvas,
  type AutomationStep,
  type AutomationTrigger,
  type StepKind,
} from "@/lib/automation/types";
import type { Automation, MessageTemplateRow } from "@/db/schema";

const uid = () => `n-${Math.random().toString(36).slice(2, 10)}`;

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

export function CanvasBuilder({
  automation,
  templates,
  stats,
  locked,
  fullHeight,
  readOnly,
  toolbarExtra,
}: {
  automation: Automation;
  templates: MessageTemplateRow[];
  /** nodeId → live counters, overlaid as badges (detail page passes these). */
  stats?: Record<string, NodeStats>;
  /** Active enrollments exist — existing steps can't be reordered/removed (the
   * server enforces this too; the UI just surfaces it up front). */
  locked?: boolean;
  /** Fill the parent height (the full-screen /automation/[id]/build route) with a
   * richer toolbar (analytics toggle, test run, activate). Default = contained card. */
  fullHeight?: boolean;
  /** View-only preview (detail-page Canvas tab): no editing, no drawer, no toolbar. */
  readOnly?: boolean;
  /** Extra controls for the toolbar's right-hand group, before Save. The
   * full-screen builder puts its overflow menu (Sequence / Approvals /
   * Enrollments / Rename) here — the builder has no bar of its own, so this
   * toolbar is the only chrome those actions can hang off. */
  toolbarExtra?: ReactNode;
}) {
  return (
    <ReactFlowProvider>
      <CanvasBuilderInner
        automation={automation}
        templates={templates}
        stats={stats}
        locked={locked}
        fullHeight={fullHeight}
        readOnly={readOnly}
        toolbarExtra={toolbarExtra}
      />
    </ReactFlowProvider>
  );
}

function CanvasBuilderInner({
  automation,
  templates,
  stats,
  locked = false,
  fullHeight = false,
  readOnly = false,
  toolbarExtra,
}: {
  automation: Automation;
  templates: MessageTemplateRow[];
  stats?: Record<string, NodeStats>;
  locked?: boolean;
  fullHeight?: boolean;
  readOnly?: boolean;
  toolbarExtra?: ReactNode;
}) {
  const router = useRouter();
  const trigger = automation.trigger as AutomationTrigger;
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

  /* -------- Derived render props (labels, error rings) -------- */

  const rfNodes = useMemo(
    () =>
      nodes.map((n) => {
        const isTrigger = n.type === "trigger";
        const invalid = errorNodeIds.has(n.id) || undefined;
        const nodeStats = effectiveStats?.[n.id];
        const lockedExisting = locked && initialIds.has(n.id);
        // Fast path: nothing to inject → reuse the same object so we don't
        // re-render every node on each drag frame / drawer keystroke.
        if (!isTrigger && !invalid && !nodeStats && !lockedExisting) return n;
        return {
          ...n,
          deletable: !isTrigger && !lockedExisting,
          data: {
            ...n.data,
            ...(isTrigger ? { triggerLabel: triggerSummary(trigger) } : {}),
            invalid,
            error: errorMsgByNode.get(n.id),
            stats: nodeStats,
          },
        };
      }),
    [nodes, errorNodeIds, errorMsgByNode, trigger, effectiveStats, locked, initialIds],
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
    const y = src && tgt ? Math.round((src.position.y + tgt.position.y) / 16) * 8 : (src?.position.y ?? 0) + 150;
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
    const y = base.y + 150;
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
  const SelectedIcon =
    selectedNode && selectedNode.type !== "trigger" ? STEP_ICONS[selectedNode.type as StepKind] : RiPulseLine;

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
        /* Toolbar: palette (left) + analytics/test/validation/save/activate (right) */
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Add step</span>
          {STEP_PICKER.map((s) => {
            const Icon = STEP_ICONS[s.kind];
            return (
              <Button key={s.kind} variant="outline" size="sm" className="gap-1.5" title={s.hint} onClick={() => addStep(s.kind)}>
                <Icon className="size-3.5" /> {s.label}
              </Button>
            );
          })}
          <div className="mx-1 h-5 w-px bg-border" />
          <Button variant="ghost" size="sm" className="gap-1.5" title="Auto-arrange the flow" onClick={tidy} disabled={nodes.length < 2}>
            <RiMagicLine className="size-3.5" /> Tidy
          </Button>
          {fullHeight && hasStats ? (
            <Button
              variant={showAnalytics ? "secondary" : "ghost"}
              size="sm"
              className="gap-1.5"
              title="Overlay sent / open / click / conversion on each step"
              onClick={() => setShowAnalytics((v) => !v)}
            >
              <RiPulseLine className="size-3.5" /> Analytics
            </Button>
          ) : null}
          {fullHeight ? (
            <Button variant="ghost" size="sm" className="gap-1.5" title="Walk a real contact through the flow" onClick={() => setTestOpen(true)}>
              <RiFlaskLine className="size-3.5" /> Test
            </Button>
          ) : null}

          <div className="ml-auto flex items-center gap-3">
            {toolbarExtra}
            {errors.length > 0 ? (
              <span className="flex items-center gap-1.5 text-xs text-red-600 dark:text-red-400">
                <RiErrorWarningLine className="size-3.5 shrink-0" /> {errors[0].message}
              </span>
            ) : unreachableCount > 0 ? (
              <span className="flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400">
                <RiAlertLine className="size-3.5 shrink-0" /> {unreachableCount} step{unreachableCount === 1 ? " isn't" : "s aren't"} connected to the trigger and won&apos;t run
              </span>
            ) : (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <RiCheckboxCircleLine className="size-3.5 shrink-0" /> Flow is valid
              </span>
            )}
            <Button size="sm" className="relative gap-1.5" onClick={save} disabled={saving || errors.length > 0}>
              <RiSaveLine className="size-4" /> Save
              {dirty ? <span className="absolute -right-1 -top-1 size-2.5 rounded-full bg-amber-500 ring-2 ring-card" title="Unsaved changes" /> : null}
            </Button>
            {fullHeight ? (
              <label className="flex items-center gap-1.5 text-xs font-medium" title={enabled ? "Turn this automation off" : "Review and activate"}>
                <Switch checked={enabled} disabled={toggling} onCheckedChange={onActivateChange} />
                {enabled ? "Live" : "Off"}
              </label>
            ) : null}
          </div>
        </div>
      )}

      {locked && !readOnly ? (
        <div className="flex items-center gap-2 border-b bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
          <RiLockLine className="size-3.5 shrink-0" />
          This automation has contacts moving through it — you can add new steps at the end, but existing steps can’t be reordered or removed until they finish.
        </div>
      ) : null}

      {/* Canvas: fills the viewport on the full-screen route; capped in the
          contained/preview card (clamp: min 420px, ~60vh, never taller than 620px). */}
      <div className={cn("flex", fullHeight ? "min-h-0 flex-1" : "h-[clamp(420px,60vh,620px)]")}>
        <div ref={wrapperRef} className="min-w-0 flex-1">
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
            <MiniMap
              pannable
              position="bottom-right"
              className="!h-24 !w-36"
              nodeColor={(n) => MINIMAP_COLOR[(n.type ?? "send_message") as string] ?? EDGE_DEFAULT}
              nodeStrokeWidth={0}
            />
          </ReactFlow>
        </div>

        {/* Config drawer for the selected node (edit mode only) */}
        {selectedNode && !readOnly ? (
          <aside className="animate-rise w-96 shrink-0 overflow-y-auto border-l bg-card">
            <div className="flex items-center justify-between border-b p-4">
              <div className="flex items-center gap-2 text-sm font-medium">
                <SelectedIcon className="size-4 text-muted-foreground" />
                {selectedNode.type === "trigger" ? "Trigger" : STEP_LABELS[selectedNode.type as StepKind]}
              </div>
              {selectedNode.type !== "trigger" && !(locked && initialIds.has(selectedNode.id)) ? (
                <button
                  onClick={() => deleteNode(selectedNode.id)}
                  className="rounded p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  title="Delete node"
                >
                  <RiDeleteBinLine className="size-4" />
                </button>
              ) : null}
            </div>
            <div className="space-y-3 p-4">
              {selectedNode.type === "trigger" ? (
                <>
                  <p className="text-sm">{triggerSummary(trigger)}</p>
                  <p className="text-xs text-muted-foreground">
                    The trigger itself is configured on the Sequence tab — on the canvas it is just the flow&apos;s entry point.
                  </p>
                </>
              ) : selectedNode.data.step ? (
                <>
                  <StepFields
                    step={selectedNode.data.step}
                    templates={templates}
                    onChange={(s) => updateStep(selectedNode.id, s)}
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
                  {selectedNode.type === "condition" ? (
                    <p className="text-xs text-muted-foreground">
                      Route the branches by dragging from the ✓ (yes) and ✗ (no) handles at the bottom of the node. A branch with no edge ends the automation.
                    </p>
                  ) : null}
                  {selectedNode.type === "split" ? (
                    <p className="text-xs text-muted-foreground">
                      Drag from the A (green) and B (red) handles to the two paths you want to compare. Each contact is
                      assigned to one branch at random, consistently.
                    </p>
                  ) : null}
                </>
              ) : null}
            </div>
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
              <span className="text-right font-medium">{triggerSummary(trigger)}</span>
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
