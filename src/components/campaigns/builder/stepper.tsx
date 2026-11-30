"use client";

import { CheckIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { TONE_TEXT } from "@/components/briefing/tone";
import type { StepKey } from "@/lib/campaigns/builder-state";

export interface StepInfo {
  key: StepKey;
  label: string;
  done: boolean;
  /** One-line state summary shown under the label when the step is green
   *  ("Replenish — due soon · 312"). */
  summary?: string;
  /** The first thing stopping this step, shown INSTEAD of the summary. A step
   *  that isn't green should say what it wants, not report "Empty". */
  blocker?: string;
}

/**
 * The wizard's step strip: five full-bleed cells divided by hairlines, each
 * carrying its own state under its label — green summary, amber blocker, or
 * "locked" for ground the user hasn't reached. Clickable within visited ground,
 * never past it.
 *
 * Geometry note: this used to be a gapped `<ol>` with progress connectors and a
 * `trailing` slot holding the save state, a Draft pill and an overflow menu.
 * The connectors drew a progress bar the cells already encode, and the trailing
 * cluster was status, not navigation — both moved out, the cluster up into the
 * wizard header beside Send. What is left is one row that answers "where am I,
 * and what does each step still want".
 */
export function BuilderStepper({
  steps,
  stepIdx,
  visited,
  onGo,
}: {
  steps: StepInfo[];
  stepIdx: number;
  visited: number;
  onGo: (i: number) => void;
}) {
  return (
    <nav aria-label="Campaign steps" className="flex shrink-0 border-b bg-muted/30">
      {steps.map((s, i) => {
        const reachable = i <= Math.max(visited, stepIdx);
        const isActive = i === stepIdx;
        // Three lines, in priority order: a step you can't reach yet says so, a
        // step that isn't green says what it wants, and only a finished one gets
        // to show its summary.
        const line = !reachable ? "locked" : (s.blocker ?? s.summary ?? "");
        return (
          <button
            key={s.key}
            type="button"
            onClick={() => onGo(i)}
            disabled={!reachable}
            aria-current={isActive ? "step" : undefined}
            className={cn(
              // Below sm the five cells are ~70px wide, where a label truncates
              // to "Revi…" — worse than no label. The numbered circles carry
              // the progression on their own at that size.
              "flex min-w-0 flex-1 items-start justify-center gap-2 border-r px-2.5 py-[9px] text-left outline-none transition-colors last:border-r-0 focus-visible:ring-3 focus-visible:ring-ring/50 sm:justify-start sm:px-3",
              isActive
                ? "border-b-2 border-b-chart-4 bg-card"
                : reachable
                  ? "hover:bg-card/70"
                  : "cursor-default",
            )}
          >
            <span
              className={cn(
                "mt-px flex size-[18px] shrink-0 items-center justify-center rounded-full text-2xs font-semibold",
                s.done
                  ? "bg-delta-up text-white"
                  : isActive
                    ? "bg-chart-4 text-white"
                    : "border text-muted-foreground",
              )}
            >
              {s.done ? <CheckIcon className="size-3" /> : i + 1}
            </span>
            <span className="hidden min-w-0 flex-1 sm:block">
              <span
                className={cn(
                  "block truncate text-sm leading-[1.3]",
                  isActive ? "font-semibold text-foreground" : reachable ? "font-medium text-foreground" : "font-medium text-muted-foreground/60",
                )}
              >
                {s.label}
              </span>
              <span
                className={cn(
                  "mt-[2px] block truncate text-xs leading-[1.3]",
                  !reachable ? "text-muted-foreground/60" : s.blocker ? cn("font-medium", TONE_TEXT.warn) : "text-muted-foreground",
                )}
              >
                {line}
              </span>
            </span>
          </button>
        );
      })}
    </nav>
  );
}
