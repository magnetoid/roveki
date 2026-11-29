"use client";

/**
 * The two small controls that float over the canvas: the zoom readout and the
 * add-a-step button. They live outside canvas-builder.tsx because ZoomReadout
 * subscribes to React Flow's viewport, which changes on every pan and zoom
 * frame — keeping it a separate component is what stops the whole builder
 * re-rendering twelve characters' worth of text.
 */
import { useEffect, useRef, useState } from "react";
import { useViewport } from "@xyflow/react";
import { RiAddLine } from "@/lib/icons/remix-shim";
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
      className="pointer-events-none absolute bottom-3 left-[52px] z-10 rounded-[6px] border bg-card px-2.5 py-1 text-11 font-medium text-muted-foreground"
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
        <div role="menu" className="absolute bottom-11 right-0 w-60 rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg">
          <div className="px-2.5 py-1.5 text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">Add step</div>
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
                  <span className="block text-12p5 font-medium">{sp.label}</span>
                  <span className="block text-11p5 leading-[1.4] text-muted-foreground">{sp.hint}</span>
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
