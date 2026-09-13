/**
 * The step interpreter: pure control flow over injected effects. Walks an
 * enrollment through its steps, deciding what happens and when, and performing
 * nothing itself.
 */
import type { Automation, AutomationEnrollment } from "@/db/schema";
import { nextWaitOccurrence, DEFAULT_TZ } from "@/lib/automation/send-window";
import { fnv1a } from "@/lib/fnv";
import { END_JUMP } from "@/lib/automation/types";
import type { AutomationStep } from "@/lib/automation/types";

import { type AdvanceOutcome, type EngineDeps } from "./deps";
/* ------------------------------------------------------------------ */
/* Step interpreter (pure control flow over injected effects)         */
/* ------------------------------------------------------------------ */

/**
 * Advance one enrollment as far as it can go in this tick: it walks steps,
 * pausing on `wait` (sets wakeAt) or on an approval-gated send (blocks), and
 * stops at the end (completes). Tags/tasks and (under autoSend) sends execute
 * inline and the cursor moves on.
 */
export async function advanceEnrollment(
  e: Pick<AutomationEnrollment, "id" | "automationId" | "customerKey" | "currentStepIndex">,
  a: Pick<Automation, "id" | "steps" | "autoSend">,
  deps: EngineDeps,
): Promise<AdvanceOutcome> {
  const steps = (a.steps ?? []) as AutomationStep[];
  let idx = e.currentStepIndex;

  // Goal check at wake time, BEFORE any step effect: a customer who converted
  // mid-wait exits here — the automation can never message someone after
  // they've already done the thing it was nudging them toward.
  if (deps.goalMet?.(a.id, e.customerKey) && deps.exit) {
    await deps.exit(e.id, "goal_met");
    return { outcome: "exited" };
  }

  // Exit rule, also at wake time but AFTER the goal — a customer matching both
  // exits as a conversion (goal_met), never as a suppression.
  if (deps.exitRuleMet?.(a.id, e.customerKey) && deps.exit) {
    await deps.exit(e.id, "exit_rule");
    return { outcome: "exited" };
  }

  // Canvas-compiled steps carry explicit jumps (`next`, trueNext/falseNext);
  // linear-builder steps omit them and fall through to index + 1. A hop
  // budget guards against a malformed compile ever spinning this loop.
  const after = (step: AutomationStep): number => step.next ?? idx + 1;
  let hops = 0;
  const MAX_HOPS = Math.max(steps.length * 4, 32);

  while (true) {
    if (++hops > MAX_HOPS) throw new Error(`automation ${a.id}: step jumps exceeded ${MAX_HOPS} hops`);
    if (idx < 0 || idx >= steps.length) {
      await deps.complete(e.id);
      return steps.length === 0 ? { outcome: "empty" } : { outcome: "completed" };
    }
    const step = steps[idx];

    if (step.kind === "wait") {
      const ms = step.amount * (step.unit === "days" ? 86_400_000 : 3_600_000);
      let wakeAt = new Date(deps.now().getTime() + ms);
      // Richer targeting: land on a specific weekday/time after the delay
      // (optional fields — legacy waits behave exactly as before).
      if (step.untilTime || step.untilDow != null) {
        wakeAt = nextWaitOccurrence(wakeAt, { untilTime: step.untilTime, untilDow: step.untilDow }, deps.timezone ?? DEFAULT_TZ);
      }
      if (deps.shapeSendTime) wakeAt = deps.shapeSendTime(wakeAt, "wait");
      // A terminal wait (next = END_JUMP) parks at END_JUMP itself — the next tick
      // completes it (idx < 0 above). It must NOT park at steps.length: that positional
      // sentinel is shared by every terminal branch, so a later "add a step" append
      // (which grows the array) turns that index into a real step and would pull these
      // already-finished enrollments into a sibling branch's newly-appended step.
      const resume = after(step);
      await deps.setWaiting(e.id, resume < 0 ? END_JUMP : resume, wakeAt);
      return { outcome: "waiting", wakeAt };
    }

    if (step.kind === "split") {
      // Deterministic roll — an idempotent re-run of this enrollment always
      // takes the same branch (no RNG in the engine). Recorded as an action
      // row (deduped by (enrollmentId, stepIndex)) for per-branch stats + the
      // enrollment timeline.
      const takeA = fnv1a(`${a.id}:${e.id}:${idx}`) % 100 < step.percentA;
      await deps.recordAction(e.id, a.id, e.customerKey, {
        stepIndex: idx,
        kind: "split",
        status: "sent",
        payload: { branch: takeA ? "a" : "b" },
      });
      idx = (takeA ? step.trueNext : step.falseNext) ?? idx + 1;
      continue;
    }

    if (step.kind === "condition") {
      const pass = await deps.matchesCondition(e.customerKey, step);
      if (pass) {
        idx = step.trueNext ?? idx + 1;
        continue;
      }
      if (step.falseNext !== undefined) {
        idx = step.falseNext;
        continue;
      }
      if (step.onFalse === "skip_to_end") {
        await deps.complete(e.id);
        return { outcome: "completed" };
      }
      idx += 2; // legacy skip_next
      continue;
    }

    if (step.kind === "add_tag") {
      await deps.addTag(e.customerKey, step.tag);
      await deps.recordAction(e.id, a.id, e.customerKey, {
        stepIndex: idx,
        kind: "tag",
        status: "sent",
        payload: { tag: step.tag },
      });
      idx = after(step);
      continue;
    }

    if (step.kind === "create_task") {
      // Claim the step BEFORE the side effect (mirrors the send path). Creating
      // a task is not idempotent, so a retry after a mid-step crash, or two
      // overlapping ticks, would otherwise insert duplicate tasks — the unique
      // (enrollmentId, stepIndex) action row is what dedupes them.
      const claim = await deps.recordAction(e.id, a.id, e.customerKey, {
        stepIndex: idx,
        kind: "task",
        status: "approved", // claimed; flipped to sent once the task exists
        payload: { title: step.title, taskType: step.taskType, priority: step.priority },
      });
      if (!claim.inserted) {
        idx = after(step); // another run already created this task
        continue;
      }
      const taskId = await deps.createTask(e.customerKey, step);
      await deps.updateAction(claim.id, { status: "sent", taskId });
      idx = after(step);
      continue;
    }

    // step.kind === "send_message"
    // Quiet hours: an auto-send due inside the window parks ON this step until
    // the window opens — BEFORE any render or claim, so no action row exists
    // and the wake re-enters the same step cleanly (the claim-first dedupe
    // still guards a double-fire). Approval drafts are NOT deferred: creating
    // a draft isn't a send, and the human approves in daytime anyway.
    if (a.autoSend && deps.shapeSendTime) {
      const now = deps.now();
      const shaped = deps.shapeSendTime(now, "send");
      if (shaped.getTime() > now.getTime()) {
        await deps.setWaiting(e.id, idx, shaped);
        return { outcome: "waiting", wakeAt: shaped };
      }
    }
    const { subject, body } = await deps.renderBody(e.customerKey, step);

    if (!a.autoSend) {
      // Approval-first: queue a draft and pause the cursor on this step until
      // a human approves/skips (later steps presuppose this message went out).
      const { id, inserted } = await deps.recordAction(e.id, a.id, e.customerKey, {
        stepIndex: idx,
        kind: "send",
        channel: step.channel,
        status: "pending_approval",
        payload: { subject, body },
      });
      // If not inserted, an action already exists for this step. If it's still
      // pending we simply re-block; if it was already resolved the enrollment
      // cursor would have moved, so this path only re-blocks live drafts.
      await deps.blockOnApproval(e.id, idx, id);
      void inserted;
      return { outcome: "blocked", actionId: id };
    }

    // Auto-send: claim the step first (dedupe), then gate + send.
    const claim = await deps.recordAction(e.id, a.id, e.customerKey, {
      stepIndex: idx,
      kind: "send",
      channel: step.channel,
      status: "approved", // claimed; flipped to sent/failed/skipped below
      payload: { subject, body },
    });
    if (!claim.inserted) {
      // Another run already handled this step — move past it.
      idx = after(step);
      continue;
    }

    const gate = await deps.canContact(e.customerKey, step.channel);
    if (!gate.ok) {
      await deps.updateAction(claim.id, { status: "skipped", payload: { subject, body, reason: gate.reason } });
      idx = after(step);
      continue;
    }
    // Frequency cap AFTER consent (consent skip-reasons are compliance-meaningful
    // and must win the audit trail) but BEFORE any recipient lookup or send.
    if (deps.checkFrequencyCap && !(await deps.checkFrequencyCap(a.id, e.customerKey)).ok) {
      await deps.updateAction(claim.id, { status: "skipped", payload: { subject, body, reason: "frequency_capped" } });
      idx = after(step);
      continue;
    }
    const to = await deps.resolveRecipient(e.customerKey, step.channel);
    if (!to && step.channel !== "telegram") {
      await deps.updateAction(claim.id, { status: "skipped", payload: { subject, body, reason: "no_recipient" } });
      idx = after(step);
      continue;
    }
    const res = await deps.send(step.channel, to ?? "", subject, body, e.customerKey, claim.id);
    await deps.updateAction(claim.id, {
      status: res.ok ? "sent" : "failed",
      messageId: res.messageId,
      error: res.ok ? undefined : res.error,
      sentAt: deps.now(),
    });
    idx = after(step);
  }
}
