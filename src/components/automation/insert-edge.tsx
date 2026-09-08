"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type EdgeProps } from "@xyflow/react";
import { STEP_PICKER } from "./defaults";
import { STEP_ICONS } from "./step-card";
import type { StepKind } from "@/lib/automation/types";

export interface InsertEdgeData {
  /** Show the "+" insert affordance at the edge midpoint. */
  insertable?: boolean;
  /** Branch label + colour (Yes/No, A/B) drawn by us since this is a custom edge. */
  branchLabel?: string;
  branchColor?: string;
  onPick?: (edgeId: string, kind: StepKind) => void;
  [key: string]: unknown;
}

/**
 * Smooth-step edge with an inline "+" that inserts a step between the two nodes
 * (n8n/Klaviyo pattern). Also renders the branch label itself, so all edges can
 * share this one edge type. Insert is hidden when `insertable` is false (e.g. an
 * append-only locked automation with live enrollments).
 */
export function InsertEdge(props: EdgeProps) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, style } = props;
  const data = (props.data ?? {}) as InsertEdgeData;
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  // Menu is rendered in a portal (below) at fixed screen coords, so it escapes
  // React Flow's edge-label layer — which sits *under* the nodes layer, so an
  // in-flow menu is drawn behind the downstream nodes no matter its z-index.
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    const r = btnRef.current?.getBoundingClientRect();
    // getBoundingClientRect already accounts for the canvas pan/zoom transform,
    // so these screen coords position the fixed menu correctly at any zoom.
    if (r) setMenuPos({ left: r.left + r.width / 2, top: r.bottom + 6 });
    setOpen(true);
  }
  const [edgePath, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  return (
    <>
      <BaseEdge id={id} path={edgePath} markerEnd={markerEnd} style={style} />
      <EdgeLabelRenderer>
        <div
          className="nodrag nopan absolute flex flex-col items-center"
          style={{ transform: `translate(-50%,-50%) translate(${labelX}px,${labelY}px)`, pointerEvents: "all" }}
        >
          {data.branchLabel ? (
            <span
              className="mb-0.5 rounded px-1 text-[10px] font-semibold leading-tight"
              style={{ color: data.branchColor, background: "var(--card)" }}
            >
              {data.branchLabel}
            </span>
          ) : null}
          {data.insertable ? (
            <div className="relative">
              <button
                ref={btnRef}
                type="button"
                onClick={toggle}
                aria-label="Insert a step here"
                title="Insert a step here"
                className="flex size-5 items-center justify-center rounded-full border bg-background text-sm leading-none text-muted-foreground shadow-sm transition-colors hover:border-primary hover:bg-primary hover:text-primary-foreground"
              >
                +
              </button>
              {open && menuPos
                ? createPortal(
                    <>
                      <div className="fixed inset-0 z-[60]" onClick={() => setOpen(false)} aria-hidden />
                      <div
                        className="fixed z-[61] w-44 -translate-x-1/2 rounded-md border bg-popover p-1 shadow-lg"
                        style={{ left: menuPos.left, top: menuPos.top }}
                      >
                        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Insert step
                        </div>
                        {STEP_PICKER.map((s) => {
                          const Icon = STEP_ICONS[s.kind];
                          return (
                            <button
                              key={s.kind}
                              type="button"
                              onClick={() => {
                                data.onPick?.(id, s.kind);
                                setOpen(false);
                              }}
                              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
                            >
                              <Icon className="size-3.5 text-muted-foreground" /> {s.label}
                            </button>
                          );
                        })}
                      </div>
                    </>,
                    document.body,
                  )
                : null}
            </div>
          ) : null}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
