/**
 * The interpreter's IO boundary: the effects it may perform, the shape of an
 * action it records, and the outcome it reports. Every effect is injected, which
 * is what lets the step interpreter be tested without a database.
 */
import { type MessageChannel } from "@/lib/messaging";
import type { AutomationStep, ActionStatus, ActionPayload } from "@/lib/automation/types";

export const SUBJECT_FALLBACK = "A note from Roveki CRM";

/* ------------------------------------------------------------------ */
/* Injectable effects — the interpreter's IO boundary                 */
/* ------------------------------------------------------------------ */

export interface RecordActionInput {
  stepIndex: number;
  kind: "send" | "tag" | "task" | "split";
  channel?: MessageChannel;
  status: ActionStatus;
  payload: ActionPayload;
  messageId?: number;
  taskId?: number;
}

/** Roll a date forward to the next working day (0–6, 0 = Sun). No-op if already
 * working. Uses UTC day-of-week so the result is stable regardless of the
 * server's local timezone (Vercel runs UTC; a local dev box may not). */
export function rollToWorkingDay(date: Date, workingDays: number[]): Date {
  const set = new Set(workingDays);
  const d = new Date(date);
  for (let i = 0; i < 7 && !set.has(d.getUTCDay()); i++) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

export interface EngineDeps {
  now(): Date;
  /** Send-time shaping (quiet hours + working days), pre-bound to project
   * prefs by the orchestrator. "wait" = working-day roll + quiet hours on a
   * computed wakeAt; "send" = quiet hours only (a send already due on a
   * Saturday still fires — working days shape waits, not sends). Absent in
   * tests/simulation → no shaping. */
  shapeSendTime?(date: Date, context: "wait" | "send"): Date;
  /** IANA timezone for wait-until targeting (default Europe/London). */
  timezone?: string;
  matchesCondition(customerKey: string, step: Extract<AutomationStep, { kind: "condition" }>): Promise<boolean>;
  canContact(customerKey: string, channel: MessageChannel): Promise<{ ok: boolean; reason?: string }>;
  resolveRecipient(customerKey: string, channel: MessageChannel): Promise<string | null>;
  /** Render the message body for this customer (template vars substituted). */
  renderBody(customerKey: string, step: Extract<AutomationStep, { kind: "send_message" }>): Promise<{ subject: string; body: string }>;
  send(channel: MessageChannel, to: string, subject: string, body: string, customerKey: string, actionId?: number): Promise<{ ok: boolean; messageId?: number; error?: string }>;
  addTag(customerKey: string, tag: string): Promise<void>;
  createTask(customerKey: string, step: Extract<AutomationStep, { kind: "create_task" }>): Promise<number>;
  /** Insert an action row; returns its id and whether it was newly inserted (dedupe). */
  recordAction(enrollmentId: number, automationId: number, customerKey: string, input: RecordActionInput): Promise<{ id: number; inserted: boolean }>;
  updateAction(actionId: number, patch: { status: ActionStatus; messageId?: number; taskId?: number; error?: string; payload?: ActionPayload; sentAt?: Date }): Promise<void>;
  setWaiting(enrollmentId: number, nextIndex: number, wakeAt: Date): Promise<void>;
  blockOnApproval(enrollmentId: number, stepIndex: number, actionId: number): Promise<void>;
  complete(enrollmentId: number): Promise<void>;
  /** Goal check — true when this customer meets the automation's goal NOW.
   * Synchronous by design: the orchestrator precomputes one matching-keys set
   * per goal-automation per tick (never a per-enrollment query). Paired with
   * `exit`: both present (real deps) or both absent (goal-free tests). */
  goalMet?(automationId: number, customerKey: string): boolean;
  /** Exit rule (suppression) — precomputed per tick exactly like goalMet.
   * Checked at wake AFTER the goal: when both match, the customer exits as a
   * conversion, not a suppression. Absent = no exit rules (tests, dry-runs). */
  exitRuleMet?(automationId: number, customerKey: string): boolean;
  /** Frequency cap — `ok: false` means this send would exceed the project-wide
   * cap and must be SKIPPED (the flow continues; never delayed). Absent = no
   * cap (tests, dry-runs, cap disabled). */
  checkFrequencyCap?(automationId: number, customerKey: string): Promise<{ ok: boolean }>;
  /** Exit the enrollment early (goal met) — a conversion, not a completion. */
  exit?(enrollmentId: number, reason: string): Promise<void>;
}

export type AdvanceOutcome =
  | { outcome: "completed" }
  | { outcome: "waiting"; wakeAt: Date }
  | { outcome: "blocked"; actionId: number }
  | { outcome: "exited" }
  | { outcome: "empty" };
