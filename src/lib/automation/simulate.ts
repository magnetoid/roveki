/**
 * Test-run simulator — walks a REAL contact through an automation using the
 * REAL step interpreter (advanceEnrollment) with record-only effects:
 * conditions and the goal evaluate against live data (read-only), message
 * bodies render with the contact's real variables, but nothing sends, no tag
 * is written, no task is created, and no enrollment/action row is touched.
 * Zero DB writes by construction — every mutating dep only appends to the
 * trace. Waits collapse to instant (their duration is reported); an
 * approval-gated send reports "would await approval" and then simulate-
 * approves itself so the rest of the flow can be previewed.
 */
import type { Automation } from "@/db/schema";
import {
  advanceEnrollment,
  resolveRecipient,
  buildTemplateVars,
  type EngineDeps,
} from "@/lib/automation/engine";
import { canContact } from "@/lib/messaging/consent";
import { matchesKey, matchingKeys } from "@/lib/segments/evaluate";
import { renderTemplate } from "@/lib/messaging/templates";
import { compileCanvas } from "@/lib/automation/graph";
import { STEP_LABELS, type AutomationStep } from "@/lib/automation/types";

export interface SimTraceEntry {
  stepIndex: number;
  nodeId: string | null;
  kind: string;
  label: string;
  outcome:
    | "would_send"
    | "would_skip"
    | "would_await_approval"
    | "would_tag"
    | "would_task"
    | "waited"
    | "condition"
    | "branched"
    | "goal_exit"
    | "completed";
  detail?: string;
  renderedSubject?: string;
  renderedBody?: string;
  waitMs?: number;
  branch?: "a" | "b";
  conditionResult?: boolean;
}

export interface SimResult {
  trace: SimTraceEntry[];
  finished: "completed" | "goal_exit" | "cap_reached" | "empty";
}

const MAX_ITERATIONS = 50;

export async function runSimulation(automation: Automation, customerKey: string): Promise<SimResult> {
  const steps = (automation.steps ?? []) as AutomationStep[];
  const order = automation.canvas ? compileCanvas(automation.canvas).order : [];
  const nodeId = (i: number) => order[i] ?? null;
  const trace: SimTraceEntry[] = [];

  // Goal set computed once up front (one read-only scan, like the real tick).
  const goalKeys = automation.goal?.criteria ? new Set(await matchingKeys(automation.goal.criteria)) : null;

  const cursor = { index: 0 };
  let fakeActionId = 0;

  const meta = (stepIndex: number) => {
    const step = steps[stepIndex];
    return { stepIndex, nodeId: nodeId(stepIndex), kind: step?.kind ?? "?", label: step ? STEP_LABELS[step.kind] : "?" };
  };

  const deps: EngineDeps = {
    now: () => new Date(),
    matchesCondition: async (key, step) => {
      const pass = await matchesKey(step.criteria, key);
      // The interpreter passes the exact array element it's on, so indexOf finds it.
      const idx = steps.indexOf(step as AutomationStep);
      trace.push({
        ...meta(idx),
        outcome: "condition",
        conditionResult: pass,
        detail: pass ? "Rule matched → Yes branch" : "Rule didn't match → No branch",
      });
      return pass;
    },
    canContact: (key, channel) => canContact(key, channel),
    resolveRecipient,
    renderBody: async (key, step) => {
      const vars = await buildTemplateVars(key);
      return {
        subject: step.subject ? renderTemplate(step.subject, vars) : "A note from us",
        body: renderTemplate(step.body, vars),
      };
    },
    send: async () => ({ ok: true }), // no-op — recordAction already traced the intent
    addTag: async () => {},
    createTask: async () => -1,
    recordAction: async (_e, _a, _key, input) => {
      const base = meta(input.stepIndex);
      if (input.kind === "split") {
        trace.push({ ...base, outcome: "branched", branch: input.payload.branch, detail: `Rolled branch ${input.payload.branch?.toUpperCase()}` });
      } else if (input.kind === "tag") {
        trace.push({ ...base, outcome: "would_tag", detail: `Would add tag “${input.payload.tag}”` });
      } else if (input.kind === "task") {
        trace.push({ ...base, outcome: "would_task", detail: `Would create task “${input.payload.title}”` });
      } else if (input.status === "pending_approval") {
        trace.push({
          ...base,
          outcome: "would_await_approval",
          detail: "Approval-first is on — this would wait in the approvals queue. The test run approves it to continue.",
          renderedSubject: input.payload.subject,
          renderedBody: input.payload.body,
        });
      } else {
        trace.push({ ...base, outcome: "would_send", renderedSubject: input.payload.subject, renderedBody: input.payload.body });
      }
      return { id: ++fakeActionId, inserted: true };
    },
    updateAction: async (_id, patch) => {
      // A skip decided after the claim (consent / no recipient) amends the last send entry.
      if (patch.status === "skipped" && trace.length) {
        const last = trace[trace.length - 1];
        last.outcome = "would_skip";
        last.detail = `Skipped: ${patch.payload?.reason ?? "unknown reason"}`;
      }
    },
    setWaiting: async (_id, nextIndex, wakeAt) => {
      const idx = cursor.index;
      const step = steps[idx];
      trace.push({
        ...meta(idx),
        outcome: "waited",
        waitMs: wakeAt.getTime() - Date.now(),
        detail: step?.kind === "wait" ? `Waits ${step.amount} ${step.unit} (fast-forwarded in the test run)` : "Waits",
      });
      cursor.index = nextIndex;
    },
    blockOnApproval: async (_id, stepIndex) => {
      // Simulate-approve: continue past the blocked step, honouring its jump.
      const step = steps[stepIndex];
      const resume = step?.next ?? stepIndex + 1;
      cursor.index = resume < 0 ? steps.length : resume;
    },
    complete: async () => {},
    exit: async () => {},
    goalMet: (_aid, key) => goalKeys?.has(key) ?? false,
  };

  let finished: SimResult["finished"] = "cap_reached";
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const before = cursor.index;
    const outcome = await advanceEnrollment(
      { id: -1, automationId: automation.id, customerKey, currentStepIndex: cursor.index },
      { id: automation.id, steps: automation.steps, autoSend: automation.autoSend },
      deps,
    );
    if (outcome.outcome === "completed") {
      trace.push({ stepIndex: -1, nodeId: null, kind: "end", label: "End", outcome: "completed", detail: "Flow completed." });
      finished = "completed";
      break;
    }
    if (outcome.outcome === "empty") {
      finished = "empty";
      break;
    }
    if (outcome.outcome === "exited") {
      trace.push({
        stepIndex: -1,
        nodeId: null,
        kind: "goal",
        label: "Goal met",
        outcome: "goal_exit",
        detail: "This contact already meets the goal — they'd exit as a conversion before any step runs.",
      });
      finished = "goal_exit";
      break;
    }
    // waiting/blocked moved the cursor via the deps above; guard a self-loop.
    if (cursor.index === before) cursor.index = before + 1;
  }

  return { trace, finished };
}
