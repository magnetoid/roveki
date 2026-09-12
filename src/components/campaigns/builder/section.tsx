"use client";

import { cn } from "@/lib/utils";
import { TONE_DOT, TONE_TEXT, TONE_TINT } from "@/components/briefing/tone";

/** Step-stage heading block shared by every wizard step. `action` is the
 * right-hand control cluster (Open designer, Send test…), mirroring Panel's
 * slot in the briefing primitives so the two read the same way. */
export function Section({
  title,
  hint,
  action,
  children,
}: {
  title: string;
  hint?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-heading text-[16px] font-black tracking-tight">{title}</h2>
          {hint ? <p className="mt-1 text-[12.5px] leading-[1.5] text-muted-foreground">{hint}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {children}
    </div>
  );
}

/**
 * The step's open gates, stated as what is blocking the send and — where the
 * fix is somewhere else — a button that goes there.
 *
 * This replaced a bare amber `<ul>` that listed the same sentences with no lede
 * and no way out of them. The action slot is the point: a banner that names a
 * problem without a route to it is a dead end, and every step already shows
 * these strings, so the only thing that was missing was the verb.
 *
 * Fix buttons only appear when they lead OFF the current step (the designer,
 * Settings → Connectors). The banner renders on the step you are already on, so
 * "Choose audience" while standing on the Audience step would be a button that
 * does nothing — the segment picker is already the thing under it.
 */
export function GateBanner({
  issues,
  action,
}: {
  issues?: string[];
  /** One dark fix-action, rendered at the end of the first banner. */
  action?: React.ReactNode;
}) {
  if (!issues?.length) return null;
  return (
    <div className="space-y-1.5">
      {issues.map((msg, i) => (
        <div
          key={msg}
          className={cn("flex items-start gap-2.5 rounded-[7px] border px-[9px] py-[7px]", TONE_TINT.warn)}
        >
          <span className={cn("mt-[5px] size-[7px] shrink-0 rounded-full", TONE_DOT.warn)} aria-hidden />
          <p className="min-w-0 flex-1 text-[12px] leading-[1.5] text-foreground">
            <span className={cn("font-black", TONE_TEXT.warn)}>Blocking send:</span> {msg}
          </p>
          {/* The action belongs to the first issue only — two fix buttons on one
              stack is a choice the reader has to make before they can act. */}
          {action && i === 0 ? <div className="shrink-0">{action}</div> : null}
        </div>
      ))}
    </div>
  );
}

/** Previous name for the same component. Three step files still import it and
 * pass only `issues`, which is exactly the action-less banner. */
export { GateBanner as IssueList };
