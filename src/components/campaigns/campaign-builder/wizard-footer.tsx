"use client";

import { Button } from "@/components/ui/button";
import { RiArrowLeftLine, RiArrowRightLine } from "@/lib/icons/remix-shim";

/**
 * Back and Next.
 *
 * The step strip above cannot advance past the highest step reached, so
 * dropping this bar would make forward progress impossible on a fresh draft.
 * Its Send button did move out: it now sits in the header, where it is visible
 * from step one instead of appearing at the end.
 */
export function WizardFooter({
  stepIdx,
  stepCount,
  nextLabel,
  currentDone,
  reachable,
  onBack,
  onNext,
}: {
  stepIdx: number;
  stepCount: number;
  /** The next step's name, or null on the last step (Next is hidden there). */
  nextLabel: string | null;
  /** Whether the step on stage passes its own gate. */
  currentDone: boolean;
  /** Recipient count for the hint, when an estimate matching the audience exists. */
  reachable: number | null;
  onBack: () => void;
  onNext: () => void;
}) {
  return (
    <footer className="flex shrink-0 flex-wrap items-center gap-3 border-t bg-background/95 px-4 py-3">
      <Button variant="outline" onClick={onBack} className={stepIdx === 0 ? "invisible" : ""}>
        <RiArrowLeftLine className="size-4" /> Back
      </Button>
      <span className="text-xs text-muted-foreground">
        Step {stepIdx + 1} of {stepCount}
        {reachable != null ? <span className="hidden sm:inline"> · {reachable} recipients</span> : null}
      </span>
      <div className="ml-auto flex items-center gap-2">
        {nextLabel ? (
          <Button onClick={onNext} disabled={!currentDone}>
            Next: {nextLabel} <RiArrowRightLine className="size-4" />
          </Button>
        ) : null}
      </div>
    </footer>
  );
}
