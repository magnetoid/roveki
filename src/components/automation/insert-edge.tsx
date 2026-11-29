"use client";

import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type EdgeProps } from "@xyflow/react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
              className="mb-0.5 rounded px-1 text-2xs font-medium leading-tight"
              style={{ color: data.branchColor, background: "var(--card)" }}
            >
              {data.branchLabel}
            </span>
          ) : null}
          {data.insertable ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-xs"
                    aria-label="Insert a step here"
                    title="Insert a step here"
                    className="size-5 rounded-full bg-background text-sm leading-none text-muted-foreground shadow-sm hover:border-primary hover:bg-primary hover:text-primary-foreground"
                  />
                }
              >
                +
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center" className="w-44">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Insert step</DropdownMenuLabel>
                  {STEP_PICKER.map((s) => {
                    const Icon = STEP_ICONS[s.kind];
                    return (
                      <DropdownMenuItem key={s.kind} onClick={() => data.onPick?.(id, s.kind)}>
                        <Icon className="size-3.5 text-muted-foreground" /> {s.label}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
