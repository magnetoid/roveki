"use client";

/**
 * The two small controls that float over the canvas: the zoom readout and the
 * add-a-step button. They live outside canvas-builder.tsx because ZoomReadout
 * subscribes to React Flow's viewport, which changes on every pan and zoom
 * frame — keeping it a separate component is what stops the whole builder
 * re-rendering twelve characters' worth of text.
 */
import { useViewport } from "@xyflow/react";
import { PlusIcon } from "lucide-react";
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


/**
 * Bottom-left zoom readout. Its own component so React Flow's viewport — which
 * changes on every pan and zoom frame — re-renders twelve characters instead of
 * the whole builder.
 */
export function ZoomReadout() {
  const { zoom } = useViewport();
  return (
    <span
      className="pointer-events-none absolute bottom-3 left-[52px] z-10 rounded-md border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground"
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
export function AddStepButton({ onPick }: { onPick: (kind: StepKind) => void }) {
  return (
    <div className="absolute bottom-3 right-3 z-10">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              size="icon"
              title="Add a step to the end of the flow"
              aria-label="Add a step"
              className="bg-foreground text-background shadow-md hover:bg-foreground/90"
            />
          }
        >
          <PlusIcon className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top" className="w-60">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Add step</DropdownMenuLabel>
            {STEP_PICKER.map((sp) => {
              const Icon = STEP_ICONS[sp.kind];
              return (
                <DropdownMenuItem key={sp.kind} title={sp.hint} onClick={() => onPick(sp.kind)} className="items-start gap-2">
                  <Icon className="mt-[3px] size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{sp.label}</span>
                    <span className="block text-xs leading-[1.4] text-muted-foreground">{sp.hint}</span>
                  </span>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
