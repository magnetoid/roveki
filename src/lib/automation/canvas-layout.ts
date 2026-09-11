/**
 * Pure canvas ⇄ React Flow mapping + auto-layout for the visual automation
 * builder. Extracted from canvas-builder.tsx so they carry no React state and
 * can be unit-tested. Types only from @xyflow/react and the node component —
 * erased at build time, so this stays a plain (non-client) module.
 */
import type { Edge } from "@xyflow/react";
import type { FlowNode } from "@/components/automation/nodes";
import type { AutomationCanvas, CanvasNode, CanvasEdge } from "@/lib/automation/types";

/** Stored canvas → React Flow nodes/edges. */
export function toFlow(canvas: AutomationCanvas): { nodes: FlowNode[]; edges: Edge[] } {
  return {
    nodes: (canvas.nodes ?? []).map((n) => ({
      id: n.id,
      type: n.kind,
      position: { x: n.x, y: n.y },
      data: n.kind === "trigger" ? {} : { step: n.step },
    })),
    edges: (canvas.edges ?? []).map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.handle,
    })),
  };
}

/** React Flow nodes/edges → the stored canvas shape (positions rounded). */
export function toCanvas(nodes: FlowNode[], edges: Edge[]): AutomationCanvas {
  return {
    nodes: nodes.map((n) => ({
      id: n.id,
      kind: (n.type ?? "trigger") as CanvasNode["kind"],
      step: n.data.step,
      x: Math.round(n.position.x),
      y: Math.round(n.position.y),
    })),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      handle: (e.sourceHandle ?? undefined) as CanvasEdge["handle"],
    })),
  };
}

/** Tidy the graph into a clean top-down layered tree: longest-path depth (so a
 * node never sits above its parent), siblings spread within each level, centred
 * on x=0, snapped to the 8px grid. Returns id → position. */
export function autoLayout(nodes: FlowNode[], edges: Edge[]): Map<string, { x: number; y: number }> {
  // Card geometry, kept in step with NodeShell in components/automation/nodes.tsx:
  // a 336px card so a three-counter row fits on one line, and a 200px vertical
  // step so the tallest card (header + body + counters + branch footer) still
  // leaves an edge visible between two levels.
  const NODE_W = 336;
  const H_GAP = 56;
  const V_STEP = 200;
  const out = new Map<string, string[]>();
  const indeg = new Map<string, number>();
  nodes.forEach((n) => indeg.set(n.id, 0));
  edges.forEach((e) => {
    out.set(e.source, [...(out.get(e.source) ?? []), e.target]);
    indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1);
  });
  const depth = new Map<string, number>();
  nodes.forEach((n) => depth.set(n.id, 0));
  const queue = nodes.filter((n) => (indeg.get(n.id) ?? 0) === 0).map((n) => n.id);
  const indeg2 = new Map(indeg);
  while (queue.length) {
    const id = queue.shift()!;
    for (const t of out.get(id) ?? []) {
      depth.set(t, Math.max(depth.get(t) ?? 0, (depth.get(id) ?? 0) + 1));
      indeg2.set(t, (indeg2.get(t) ?? 0) - 1);
      if ((indeg2.get(t) ?? 0) === 0) queue.push(t);
    }
  }
  const byDepth = new Map<number, string[]>();
  for (const n of nodes) {
    const d = depth.get(n.id) ?? 0;
    byDepth.set(d, [...(byDepth.get(d) ?? []), n.id]);
  }
  const pos = new Map<string, { x: number; y: number }>();
  for (const [d, ids] of byDepth) {
    const totalW = ids.length * NODE_W + (ids.length - 1) * H_GAP;
    const startX = -totalW / 2;
    ids.forEach((id, i) => {
      pos.set(id, { x: Math.round((startX + i * (NODE_W + H_GAP)) / 8) * 8, y: d * V_STEP });
    });
  }
  return pos;
}
