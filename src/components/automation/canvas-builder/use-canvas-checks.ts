"use client";

import { useMemo } from "react";
import type { Edge } from "@xyflow/react";
import { validateCanvas } from "@/lib/automation/graph";
import { toCanvas } from "@/lib/automation/canvas-layout";
import type { FlowNode } from "../nodes";

/**
 * What is wrong with the graph as it currently stands.
 *
 * Everything here is derived from the nodes and edges — nothing is stored — so
 * the canvas cannot drift out of agreement with its own error rings. The
 * validation is the same `validateCanvas` the server compiles against, which is
 * what lets the builder refuse to save a graph the server would reject rather
 * than discovering it on save.
 *
 * Unreachable steps are legal, not errors: a step with no path from the trigger
 * simply never runs. It is counted rather than flagged because the operator
 * usually knows — they are mid-edit — and an error would cry wolf.
 */
export interface CanvasChecks {
  canvas: ReturnType<typeof toCanvas>;
  errors: ReturnType<typeof validateCanvas>;
  /** Nodes to draw an error ring on. */
  errorNodeIds: Set<string>;
  /** The FIRST message per node — a card has room for one. */
  errorMsgByNode: Map<string, string>;
  unreachableCount: number;
}

export function useCanvasChecks(nodes: FlowNode[], edges: Edge[]): CanvasChecks {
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

  return { canvas, errors, errorNodeIds, errorMsgByNode, unreachableCount };
}
