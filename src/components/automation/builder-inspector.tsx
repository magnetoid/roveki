"use client";

/**
 * The builder's right rail — 300px of "what is this step, and what is this flow
 * doing right now".
 *
 * It replaces a drawer that only existed while a node was selected, and that
 * therefore had nowhere to put the two things a person opening a live flow
 * actually came for: the drafts waiting on them, and how many contacts are
 * standing inside the flow. Those two were behind an overflow menu.
 *
 * The step editor itself arrives as `children` rather than being rebuilt here —
 * `StepFields` is the real editor, shared with the linear Sequence view, and a
 * second set of read-only rows describing settings would be decoration.
 */
import { RiArrowRightLine } from "@/lib/icons/remix-shim";
import { Eyebrow, Panel } from "@/components/briefing/primitives";
import { FactRows } from "@/components/briefing/rows";
import { ApprovalsPanel } from "./approvals-panel";
import { inFlowRows, type InFlowInput } from "@/lib/automation/builder-copy";
import type { PendingActionView } from "@/lib/automation/store";
import { appLocale } from "@/lib/format";

/** How many drafts the rail shows before it defers to the full queue. */
const RAIL_LIMIT = 3;

export function BuilderInspector({
  title,
  headerAction,
  children,
  approvals,
  approvalFirst,
  onOpenApprovals,
  onOpenEnrollments,
  inFlow,
}: {
  /** The selected step's kind label, or null when nothing is selected. */
  title: string | null;
  /** Delete control for the selected step, where deleting is allowed. */
  headerAction?: React.ReactNode;
  /** The real editor for the selected step. */
  children?: React.ReactNode;
  approvals: PendingActionView[];
  /** The flow drafts for approval (automations.autoSend === false). */
  approvalFirst: boolean;
  onOpenApprovals: () => void;
  onOpenEnrollments: () => void;
  inFlow: InFlowInput;
}) {
  const waiting = approvals.length;
  const flow = inFlowRows(inFlow);

  return (
    <div className="flex flex-col gap-3 p-3.5">
      <Eyebrow>Selected step</Eyebrow>

      <Panel title={title ?? "Nothing selected"} className="p-3.5" action={headerAction}>
        {children ?? (
          <p className="text-xs leading-[1.5] text-muted-foreground">
            Click a step on the canvas to edit it, or use the + button to add one.
          </p>
        )}
      </Panel>

      {/* Amber only when someone is actually being kept waiting — a permanent
          amber border would stop meaning anything. */}
      <Panel
        title="Approval queue"
        className={waiting > 0 ? "border-amber-500/40 p-3.5" : "p-3.5"}
        action={
          waiting > 0 ? (
            <span className="text-11p5 font-medium tabular-nums text-amber-600 dark:text-amber-400">
              {waiting.toLocaleString(appLocale())} waiting
            </span>
          ) : null
        }
      >
        {!approvalFirst && waiting === 0 ? (
          <p className="text-xs leading-[1.5] text-muted-foreground">
            This flow sends automatically — nothing stops here for a person. Turn on approval-first in the Sequence
            view if you want to read each message before it goes.
          </p>
        ) : (
          <ApprovalsPanel actions={approvals} variant="rail" limit={RAIL_LIMIT} onSeeAll={onOpenApprovals} />
        )}
      </Panel>

      <Panel title="Currently in flow" className="p-3.5">
        {flow.empty ? (
          <p className="text-xs leading-[1.5] text-muted-foreground">{flow.empty}</p>
        ) : (
          <FactRows rows={flow.rows.map((r) => ({ label: r.label, value: r.value, hint: r.hint }))} />
        )}
        {/* This link is the only door to the enrollment list, the conversion
            goal, the exit rule and the frequency-cap exemption. */}
        <button
          type="button"
          onClick={onOpenEnrollments}
          className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-foreground hover:underline"
        >
          Enrollments &amp; goal <RiArrowRightLine className="size-3.5" />
        </button>
      </Panel>
    </div>
  );
}
