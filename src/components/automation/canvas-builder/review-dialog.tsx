"use client";

import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { RiCheckboxCircleLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { triggerHeadline } from "@/lib/automation/builder-copy";
import type { AutomationTrigger } from "@/lib/automation/types";

/**
 * The last thing between a draft flow and a live one.
 *
 * Activating starts enrolling real contacts, so this restates what is about to
 * happen — what fires it, how many steps, whether sends wait for a person, how
 * people leave — rather than asking "are you sure?" about a noun.
 */
export function ReviewDialog({
  open,
  onClose,
  onConfirm,
  toggling,
  trigger,
  segmentName,
  stepCount,
  autoSend,
  capExempt,
  exitRule,
  goal,
  unreachableCount,
}: {
  open: boolean;
  onClose: () => void;
  /** Activate. Separate from onClose so closing is never an accidental yes. */
  onConfirm: () => void;
  toggling: boolean;
  trigger: AutomationTrigger;
  /** The watched segment's NAME — the trigger summary can only say "Segment #12". */
  segmentName: string | null;
  stepCount: number;
  autoSend: boolean;
  capExempt: boolean;
  exitRule: unknown;
  goal: unknown;
  /** Steps with no path from the trigger. Legal, but they never run. */
  unreachableCount: number;
}) {
  return (
    <Modal open={open} onClose={() => !toggling && onClose()} size="md">
      <ModalHeader title="Review & activate" onClose={() => !toggling && onClose()} />
      <ModalBody className="space-y-3 text-sm">
        <p className="text-muted-foreground">Turning this on will start enrolling contacts. Quick check:</p>
        <ul className="space-y-1.5">
          <li className="flex justify-between gap-3">
            <span className="text-muted-foreground">Trigger</span>
            <span className="text-right font-medium">{triggerHeadline(trigger, segmentName)}</span>
          </li>
          <li className="flex justify-between gap-3">
            <span className="text-muted-foreground">Steps</span>
            <span className="font-medium">{stepCount}</span>
          </li>
          <li className="flex justify-between gap-3">
            <span className="text-muted-foreground">Conversion goal</span>
            <span className="font-medium">{goal ? "Set" : "None"}</span>
          </li>
          <li className="flex justify-between gap-3">
            <span className="text-muted-foreground">Exit rule</span>
            <span className="font-medium">{exitRule ? "Set" : "None"}</span>
          </li>
          <li className="flex justify-between gap-3">
            <span className="text-muted-foreground">Frequency cap</span>
            <span className="font-medium">{capExempt ? "Ignored" : "Standard"}</span>
          </li>
          <li className="flex justify-between gap-3">
            <span className="text-muted-foreground">Sending</span>
            <span className="font-medium">{autoSend ? "Automatic" : "Approval-first"}</span>
          </li>
        </ul>
        {unreachableCount > 0 ? (
          <p className="rounded-md bg-amber-500/10 px-2.5 py-2 text-xs text-amber-700 dark:text-amber-400">
            {unreachableCount} step{unreachableCount === 1 ? " isn't" : "s aren't"} connected to the trigger and won&apos;t run.
          </p>
        ) : null}
      </ModalBody>
      <ModalFooter>
        <Button variant="ghost" onClick={onClose} disabled={toggling}>
          Cancel
        </Button>
        <Button onClick={onConfirm} disabled={toggling}>
          {toggling ? <RiLoader4Line className="size-4 animate-spin" /> : <RiCheckboxCircleLine className="size-4" />}
          Activate
        </Button>
      </ModalFooter>
    </Modal>
  );
}
