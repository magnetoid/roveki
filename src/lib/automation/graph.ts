/**
 * Canvas graph ⇄ linear steps (client-safe, pure).
 *
 * The canvas is the EDITOR's source of truth; execution always runs the
 * compiled linear array with explicit jump indices (`next`, and
 * `trueNext`/`falseNext` on conditions). Compiling — instead of interpreting
 * the graph at run time — keeps the engine's tested cursor semantics and
 * needs no enrollment migration: `currentStepIndex` still addresses the
 * compiled array, we just stopped assuming +1 ordering.
 */
import {
  END_JUMP,
  type AutomationCanvas,
  type AutomationStep,
  type CanvasEdge,
  type CanvasNode,
  type ConditionStep,
  type SplitStep,
} from "./types";

/** Nodes with two outgoing handles ("true"/"false"): conditions branch on a
 * rule, splits branch on a deterministic roll — identical edge plumbing. */
const branches = (kind: CanvasNode["kind"]): boolean => kind === "condition" || kind === "split";

export interface GraphError {
  nodeId?: string;
  message: string;
}

const MAX_NODES = 100;

/** Structural validation: one trigger, sane edges, a DAG (no cycles). */
export function validateCanvas(canvas: AutomationCanvas): GraphError[] {
  const errors: GraphError[] = [];
  const nodes = canvas.nodes ?? [];
  const edges = canvas.edges ?? [];

  if (nodes.length > MAX_NODES) errors.push({ message: `Too many nodes (max ${MAX_NODES}).` });

  const triggers = nodes.filter((n) => n.kind === "trigger");
  if (triggers.length !== 1) {
    errors.push({ message: "The canvas needs exactly one Trigger node." });
    return errors; // everything below assumes an entry point
  }

  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) {
      errors.push({ message: "An edge points at a missing node." });
      return errors;
    }
    if (e.target === triggers[0].id) errors.push({ nodeId: e.target, message: "Nothing can point back at the Trigger." });
  }

  // Outgoing-edge arity per node.
  for (const n of nodes) {
    const out = edges.filter((e) => e.source === n.id);
    if (branches(n.kind)) {
      const yes = n.kind === "split" ? "A" : "Yes";
      const no = n.kind === "split" ? "B" : "No";
      if (out.filter((e) => e.handle === "true").length > 1)
        errors.push({ nodeId: n.id, message: `A ${n.kind} can have only one ${yes} branch.` });
      if (out.filter((e) => e.handle === "false").length > 1)
        errors.push({ nodeId: n.id, message: `A ${n.kind} can have only one ${no} branch.` });
      if (out.some((e) => e.handle !== "true" && e.handle !== "false"))
        errors.push({ nodeId: n.id, message: `${n.kind === "split" ? "Split" : "Condition"} edges must leave from the ${yes} or ${no} handle.` });
    } else if (out.length > 1) {
      errors.push({ nodeId: n.id, message: "Only conditions and splits can branch — this node has multiple next steps." });
    } else if (out.length === 1 && out[0].handle !== undefined) {
      // A non-branch node's single edge must leave its default output. A stray
      // "true"/"false" handle passes arity but compileCanvas's outByHandle (which
      // requires handle===undefined) can't see it, so the step compiles to
      // END_JUMP and silently truncates the flow — reject it here instead.
      errors.push({ nodeId: n.id, message: "This step's next edge must leave its default output." });
    }
    if (n.kind !== "trigger" && !n.step) errors.push({ nodeId: n.id, message: "This step is missing its configuration." });
    // node.kind and step.kind MUST agree. Everything above (and compileCanvas's
    // edge-walk) branches on node.kind, but compileCanvas EMITS the step from
    // step.kind — so a node claiming kind "add_tag" while carrying a
    // {kind:"condition"} step validated clean, then compiled to a condition whose
    // true/false handles don't exist: both jumps became END_JUMP and every
    // enrollment stopped dead at that step, with `unreachable` empty so neither the
    // editor nor the stats flagged it. The editor can't produce this (toCanvas
    // derives kind from the node type, linearToCanvas from step.kind) — a crafted
    // API PATCH can, and route.ts casts the body without a schema.
    if (n.kind !== "trigger" && n.step && n.step.kind !== n.kind) {
      errors.push({ nodeId: n.id, message: "This step's type doesn't match its node." });
    }
  }

  // Cycle check (iterative DFS over out-edges).
  const outEdges = new Map<string, string[]>();
  for (const e of edges) outEdges.set(e.source, [...(outEdges.get(e.source) ?? []), e.target]);
  const state = new Map<string, 1 | 2>(); // 1 = visiting, 2 = done
  const stack: Array<{ id: string; phase: 0 | 1 }> = nodes.map((n) => ({ id: n.id, phase: 0 }));
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top.phase === 0) {
      if (state.get(top.id) === 2) {
        stack.pop();
        continue;
      }
      if (state.get(top.id) === 1) {
        stack.pop();
        continue;
      }
      state.set(top.id, 1);
      top.phase = 1;
      for (const next of outEdges.get(top.id) ?? []) {
        if (state.get(next) === 1) {
          errors.push({ nodeId: next, message: "The flow loops back on itself — automations must run forward only." });
          return errors;
        }
        if (state.get(next) !== 2) stack.push({ id: next, phase: 0 });
      }
    } else {
      state.set(top.id, 2);
      stack.pop();
    }
  }

  return errors;
}

export interface CompileResult {
  steps: AutomationStep[];
  errors: GraphError[];
  /** Nodes not reachable from the trigger (allowed, but never executed). */
  unreachable: string[];
  /** Canvas node id per compiled step index — maps per-step stats back onto
   * the canvas nodes. Empty when compilation failed. */
  order: string[];
}

/**
 * Compile the canvas to the executable linear array. Reachable step nodes are
 * laid out in DFS order from the trigger; each step carries an explicit jump
 * (`next`, or `trueNext`/`falseNext` for conditions). END_JUMP completes.
 */
export function compileCanvas(canvas: AutomationCanvas): CompileResult {
  const errors = validateCanvas(canvas);
  if (errors.length) return { steps: [], errors, unreachable: [], order: [] };

  const trigger = canvas.nodes.find((n) => n.kind === "trigger")!;
  const byId = new Map(canvas.nodes.map((n) => [n.id, n]));
  const outByHandle = (id: string, handle?: "true" | "false") =>
    canvas.edges.find((e) => e.source === id && (handle ? e.handle === handle : e.handle === undefined))?.target ?? null;

  // Order reachable step nodes (DFS, true branch first for stable output).
  const order: CanvasNode[] = [];
  const seen = new Set<string>();
  const visit = (id: string | null) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    const node = byId.get(id);
    if (!node || node.kind === "trigger") return;
    order.push(node);
    if (branches(node.kind)) {
      visit(outByHandle(id, "true"));
      visit(outByHandle(id, "false"));
    } else {
      visit(outByHandle(id));
    }
  };
  visit(outByHandle(trigger.id));

  const indexOf = new Map(order.map((n, i) => [n.id, i]));
  const jump = (targetId: string | null): number => (targetId ? (indexOf.get(targetId) ?? END_JUMP) : END_JUMP);

  const steps: AutomationStep[] = order.map((n) => {
    const step = { ...(n.step as AutomationStep) };
    if (step.kind === "condition" || step.kind === "split") {
      const c = step as ConditionStep | SplitStep;
      c.trueNext = jump(outByHandle(n.id, "true"));
      c.falseNext = jump(outByHandle(n.id, "false"));
      c.next = undefined;
    } else {
      step.next = jump(outByHandle(n.id));
    }
    return step;
  });

  const unreachable = canvas.nodes.filter((n) => n.kind !== "trigger" && !seen.has(n.id)).map((n) => n.id);
  return { steps, errors: [], unreachable, order: order.map((n) => n.id) };
}

/* ------------------------------------------------------------------ */
/* Legacy linear steps → a first canvas (auto-layout)                  */
/* ------------------------------------------------------------------ */

const X = 80;
const Y0 = 60;
const GAP = 130;

/** Lay out an existing linear automation as a vertical chain. Legacy
 * condition semantics become explicit edges: true → next node,
 * false → skip_next (node after next) or skip_to_end (no edge). */
export function linearToCanvas(steps: AutomationStep[]): AutomationCanvas {
  const nodes: CanvasNode[] = [{ id: "trigger", kind: "trigger", x: X, y: Y0 }];
  const edges: CanvasEdge[] = [];
  const stepId = (i: number) => `s${i}`;

  steps.forEach((step, i) => {
    nodes.push({ id: stepId(i), kind: step.kind, step, x: X, y: Y0 + GAP * (i + 1) });
  });

  const link = (source: string, targetIdx: number, handle?: "true" | "false") => {
    // END_JUMP (-1) and any out-of-range target mean "flow ends here" — emit no
    // edge. Without the < 0 guard, an END_JUMP produced an edge to node "s-1",
    // which never renders, so validateCanvas failed and the Canvas tab jammed.
    if (targetIdx < 0 || targetIdx >= steps.length) return;
    edges.push({ id: `${source}-${handle ?? "n"}-${targetIdx}`, source, target: stepId(targetIdx), handle });
  };

  if (steps.length) edges.push({ id: "t-0", source: "trigger", target: stepId(0) });
  steps.forEach((step, i) => {
    if (step.kind === "condition") {
      const c = step as ConditionStep;
      link(stepId(i), c.trueNext ?? i + 1, "true");
      if (c.falseNext !== undefined) link(stepId(i), c.falseNext, "false");
      else if (c.onFalse === "skip_next") link(stepId(i), i + 2, "false");
      // skip_to_end → no false edge (ends the flow)
    } else if (step.kind === "split") {
      const s = step as SplitStep;
      link(stepId(i), s.trueNext ?? i + 1, "true");
      link(stepId(i), s.falseNext ?? i + 1, "false");
    } else {
      link(stepId(i), step.next ?? i + 1);
    }
  });

  return { nodes, edges };
}

/* ------------------------------------------------------------------ */
/* Content-only node patch (the email-designer lane)                    */
/* ------------------------------------------------------------------ */

/** Patch ONE send node's content (subject/body/designed) and recompile.
 *
 * This is the pure core of the content-edit lane: because only content fields
 * on an existing node change, the compiled steps are guaranteed to keep their
 * length, kinds and jumps — exactly the invariants the append-only lock
 * protects — so the store may write the result even while enrollments are
 * live. Throws on an unknown node, a non-send node, or a canvas that no
 * longer compiles (corrupt input must never half-write).
 */
export function patchNodeContent(
  canvas: AutomationCanvas,
  nodeId: string,
  patch: { subject?: string; body?: string; designed?: boolean },
): { canvas: AutomationCanvas; steps: AutomationStep[] } {
  const node = canvas.nodes.find((n) => n.id === nodeId);
  if (!node || node.kind === "trigger" || !node.step) {
    throw new Error(`No step node "${nodeId}" on the canvas`);
  }
  if (node.step.kind !== "send_message") {
    throw new Error("Only message steps have designer-editable content");
  }
  const nextCanvas: AutomationCanvas = {
    ...canvas,
    nodes: canvas.nodes.map((n) => (n.id === nodeId ? { ...n, step: { ...node.step!, ...patch } } : n)),
  };
  const compiled = compileCanvas(nextCanvas);
  if (compiled.errors.length) {
    throw new Error(compiled.errors.map((e) => e.message).join(" "));
  }
  return { canvas: nextCanvas, steps: compiled.steps };
}
