"use client";

import { RiCheckLine, type RemixiconComponentType } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import type { StepKey } from "@/lib/campaigns/builder-state";

export interface StepInfo {
  key: StepKey;
  label: string;
  icon: RemixiconComponentType;
  done: boolean;
  /** One-line state summary shown under the label on md+ ("VIP · 412 reachable"). */
  summary?: string;
}

/**
 * The wizard's stage progression: numbered steps with emerald done-checks,
 * progress connectors, and a live per-step summary line — clickable within
 * visited ground, never past it.
 *
 * This is also the builder's ONLY bar. It used to sit under a second one
 * carrying the campaign name, the save state, a Details link and a Draft pill —
 * three bars once the app top bar is counted, and the name was a straight repeat
 * of the breadcrumb directly above it. The right-hand `trailing` slot absorbed
 * the parts worth keeping; the rest moved into its overflow menu.
 */
export function BuilderStepper({
  steps,
  stepIdx,
  visited,
  onGo,
  trailing,
}: {
  steps: StepInfo[];
  stepIdx: number;
  visited: number;
  onGo: (i: number) => void;
  /** Right-aligned status + overflow cluster (save state, Draft pill, More). */
  trailing?: React.ReactNode;
}) {
  return (
    <nav aria-label="Campaign steps" className="flex shrink-0 items-start gap-3 border-b px-4 py-3">
      <ol className="flex min-w-0 flex-1 items-start gap-2">
        {steps.map((s, i) => {
          const reachable = i <= Math.max(visited, stepIdx);
          const isActive = i === stepIdx;
          return (
            <li key={s.key} className={cn("flex items-start gap-2", i < steps.length - 1 ? "flex-1" : "")}>
              <button
                type="button"
                onClick={() => onGo(i)}
                disabled={!reachable}
                aria-current={isActive ? "step" : undefined}
                className={cn(
                  "flex items-center gap-2 rounded-lg py-1 pl-1 pr-1 text-left text-sm transition-colors sm:pr-3",
                  isActive ? "bg-primary/10 text-foreground" : reachable ? "text-muted-foreground hover:bg-muted/60" : "cursor-default text-muted-foreground/50",
                )}
              >
                <span
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold",
                    s.done
                      ? "border-emerald-500 bg-emerald-500 text-white"
                      : isActive
                        ? "border-primary text-primary"
                        : "border-muted-foreground/30",
                  )}
                >
                  {s.done ? <RiCheckLine className="size-3.5" /> : i + 1}
                </span>
                <span className="hidden min-w-0 flex-col sm:flex">
                  <span className="truncate font-medium">{s.label}</span>
                  {s.summary ? (
                    <span className="hidden max-w-40 truncate text-[11px] font-normal text-muted-foreground md:inline">
                      {s.summary}
                    </span>
                  ) : null}
                </span>
              </button>
              {i < steps.length - 1 ? (
                <div className={cn("mt-3 h-px min-w-3 flex-1", s.done ? "bg-emerald-500/60" : "bg-border")} />
              ) : null}
            </li>
          );
        })}
      </ol>
      {trailing ? <div className="flex shrink-0 items-center gap-2 pt-0.5">{trailing}</div> : null}
    </nav>
  );
}
