/**
 * The automation execution engine.
 *
 * `runDueAutomations()` runs on the cron tick: it ENROLLS new matching customers
 * into each enabled automation, then ADVANCES every due enrollment through its
 * steps. `advanceEnrollment()` is the step interpreter — written against an
 * injectable `EngineDeps` so the control flow can be unit-tested without a DB.
 *
 * Safety model:
 *  - per-customer cursor (automation_enrollments) with a unique (automationId,
 *    customerKey) → no double-enrollment.
 *  - per-step action rows with a unique (enrollmentId, stepIndex) → a step
 *    materialises at most one action, so overlapping ticks can't double-send.
 *  - enrollments claimed with FOR UPDATE SKIP LOCKED → concurrent ticks process
 *    disjoint sets.
 *  - consent (canContact) is re-checked at the moment of sending, never at enroll.
 */
import { and, eq, inArray, lte, or, isNull, sql } from "drizzle-orm";
import { getClient, getDb } from "@/db";
import { automations, automationEnrollments, automationActions, messages, tasks } from "@/db/schema";
import type { Automation, AutomationEnrollment } from "@/db/schema";
import { sendEmail, sendToCustomer, type MessageChannel } from "@/lib/messaging";
import { canContact } from "@/lib/messaging/consent";
import { decorateAutomationEmail } from "@/lib/messaging/email-tracking";
import { publicBaseUrl } from "@/lib/settings";
import { looksLikeHtml } from "@/lib/html";
import { addTag } from "@/lib/crm/tags";
import { renderTemplate } from "@/lib/messaging/templates";
import { matchesKey, matchingKeys } from "@/lib/segments/evaluate";
import { shapeSendTime, nextWaitOccurrence, anniversaryKeys, wallDateKey, DEFAULT_TZ, type SendWindowConfig } from "@/lib/automation/send-window";
import { fnv1a } from "@/lib/fnv";
import type { SegmentCriteria } from "@/lib/segments/types";
import { getProjectPreferences } from "@/lib/crm/project-preferences";
import { audit } from "@/lib/audit";
import { notifySafe } from "@/lib/messaging/notify";
import { END_JUMP } from "@/lib/automation/types";
import type {
  AutomationStep,
  AutomationTrigger,
  ActionStatus,
  ActionPayload,
} from "@/lib/automation/types";

const SUBJECT_FALLBACK = "A note from Roveki CRM";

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

/* ------------------------------------------------------------------ */
/* Real (DB-backed) effects                                           */
/* ------------------------------------------------------------------ */

/** Email → metrics.email (or the key itself); sms/whatsapp → contact phone; telegram → broadcast. */
export async function resolveRecipient(customerKey: string, channel: MessageChannel): Promise<string | null> {
  if (channel === "telegram") return "broadcast";
  if (channel === "email") {
    if (customerKey.includes("@")) return customerKey;
    const { rows } = await getClient().query<{ email: string | null }>(
      "select email from customer_metrics where customer_key = $1",
      [customerKey],
    );
    return rows[0]?.email ?? null;
  }
  const { rows } = await getClient().query<{ phone: string | null }>(
    "select phone from customer_contact where customer_key = $1",
    [customerKey],
  );
  return rows[0]?.phone ?? null;
}

/** Personalization vars for a customer — shared with campaigns. Back-compat
 * {name}/{clinic}/{product} keep friendly defaults; the raw fields
 * ({first_name}, {company}, {email}, …) pair with renderTemplate's
 * {token|fallback} form. */
export async function buildTemplateVars(customerKey: string): Promise<Record<string, string>> {
  const { rows } = await getClient().query<{
    first_name: string | null;
    last_name: string | null;
    email: string | null;
    company: string | null;
    city: string | null;
    country: string | null;
    recency_days: number | null;
  }>(
    // recency_days is one more column on a row this query already reads — the
    // alternative, a join against customer_product_stats for a "usual products"
    // list, would be a per-recipient extra query inside the send loop and is
    // deliberately not here.
    `select cm.first_name, cm.last_name, cm.email, cm.recency_days, cc.company, cc.city, cc.country
       from customer_metrics cm
       left join customer_contact cc on cc.customer_key = cm.customer_key
      where cm.customer_key = $1`,
    [customerKey],
  );
  const r = rows[0];
  const first = r?.first_name?.trim() ?? "";
  const last = r?.last_name?.trim() ?? "";
  const company = r?.company?.trim() ?? "";
  return {
    name: first || "there",
    clinic: company || "your clinic",
    product: "",
    first_name: first,
    last_name: last,
    full_name: [first, last].filter(Boolean).join(" "),
    email: r?.email ?? "",
    company,
    city: r?.city?.trim() ?? "",
    country: r?.country?.trim() ?? "",
    // Blank rather than "0" when they have never ordered: renderTemplate then
    // falls back to whatever the copy asked for ("{days_since_order|a while}"),
    // where a literal 0 would read as "ordered today".
    days_since_order: r?.recency_days == null ? "" : String(r.recency_days),
  };
}

let cachedSystemUser: number | null = null;
let cachedSystemUserAt = 0;
const SYSTEM_USER_TTL_MS = 5 * 60_000;
async function systemUserId(): Promise<number | null> {
  // Re-resolve periodically so a removed first-admin doesn't stay pinned as the
  // attribution user for automation-created tasks/messages forever.
  if (cachedSystemUser != null && Date.now() - cachedSystemUserAt < SYSTEM_USER_TTL_MS) return cachedSystemUser;
  const { rows } = await getClient().query<{ id: number }>(
    "select id from users where role = 'admin' and active = true order by id limit 1",
  );
  cachedSystemUser = rows[0]?.id ?? null;
  cachedSystemUserAt = Date.now();
  return cachedSystemUser;
}

/** Build the real effects bound to the DB + messaging + a system actor. */
export function defaultDeps(
  systemUser: number,
  shapeSendTime?: EngineDeps["shapeSendTime"],
  timezone?: string,
): EngineDeps {
  return {
    now: () => new Date(),
    shapeSendTime,
    timezone,
    matchesCondition: (customerKey, step) => matchesKey(step.criteria, customerKey),
    canContact: (customerKey, channel) => canContact(customerKey, channel),
    resolveRecipient,
    async renderBody(customerKey, step) {
      const vars = await buildTemplateVars(customerKey);
      return {
        subject: step.subject ? renderTemplate(step.subject, vars) : SUBJECT_FALLBACK,
        body: renderTemplate(step.body, vars),
      };
    },
    async send(channel, to, subject, body, customerKey, actionId) {
      const db = await getDb();
      // Row-first (audit #14): commit the timeline row as 'queued' BEFORE the
      // provider call, so a crash between the send and the record can't leave a
      // delivered message missing from the customer's timeline. The row keeps the
      // UNDECORATED body; decoration is applied to the outgoing copy only.
      const [row] = await db
        .insert(messages)
        .values({
          customerKey,
          channel,
          direction: "out",
          toAddr: to,
          subject: channel === "email" ? subject : null,
          body,
          userId: systemUser,
          status: "queued",
        })
        .returning({ id: messages.id });

      let res;
      if (channel === "email") {
        // Engagement tracking + one-click unsubscribe, keyed by the action row
        // (token kind "a"). Skipped when no public base URL is configured
        // (bare local dev) — tracking URLs that can't resolve would break
        // images/links. Shared with the approval path (store.ts) via
        // decorateAutomationEmail so the two dispatches can never diverge (G9).
        const base = actionId ? await publicBaseUrl() : "";
        const decorated = actionId
          ? decorateAutomationEmail(base, actionId, body, looksLikeHtml(body))
          : { body };
        res = await sendEmail(to, subject, decorated.body, decorated.headers ? { headers: decorated.headers } : undefined);
      } else {
        res = await sendToCustomer(channel, to, body);
      }

      await db
        .update(messages)
        .set({
          status: res.ok ? "sent" : "failed",
          externalId: res.id ?? null,
          error: res.ok ? null : (res.error ?? null),
        })
        .where(eq(messages.id, row.id));
      if (res.ok) {
        await audit({ userId: systemUser, action: "automation.send", entity: "customer", entityId: customerKey, detail: { channel } });
      }
      return { ok: res.ok, messageId: row?.id, error: res.error };
    },
    addTag: (customerKey, tag) => addTag(customerKey, tag, systemUser),
    async createTask(customerKey, step) {
      const db = await getDb();
      const dueAt = step.dueInDays ? new Date(Date.now() + step.dueInDays * 86_400_000) : null;
      const [row] = await db
        .insert(tasks)
        .values({
          customerKey,
          title: step.title,
          type: step.taskType || "follow_up",
          priority: step.priority || "normal",
          status: "open",
          dueAt,
          assignedUserId: systemUser,
          createdBy: systemUser,
          body: step.body || "Created by automation.",
        })
        .returning({ id: tasks.id });
      return row!.id;
    },
    async recordAction(enrollmentId, automationId, customerKey, input) {
      const db = await getDb();
      const [row] = await db
        .insert(automationActions)
        .values({
          automationId,
          enrollmentId,
          customerKey,
          stepIndex: input.stepIndex,
          kind: input.kind,
          channel: input.channel ?? null,
          status: input.status,
          payload: input.payload,
          messageId: input.messageId ?? null,
          taskId: input.taskId ?? null,
          scheduledFor: input.status === "pending_approval" ? new Date() : null,
          sentAt: input.status === "sent" ? new Date() : null,
        })
        .onConflictDoNothing({ target: [automationActions.enrollmentId, automationActions.stepIndex] })
        .returning({ id: automationActions.id });
      if (row) {
        // A new draft is waiting for a human — ping admins + managers. Wrapped so
        // a notify failure can never break the automation run.
        if (input.status === "pending_approval") {
          try {
            const { rows: staff } = await getClient().query<{ id: number }>(
              "select id from users where active and role in ('admin','manager')",
            );
            const { rows: auto } = await getClient().query<{ name: string }>(
              "select name from automations where id = $1",
              [automationId],
            );
            await notifySafe(
              staff.map((u) => u.id),
              {
                type: "approval_pending",
                title: `Automation draft awaiting approval${auto[0]?.name ? `: ${auto[0].name}` : ""}`,
                body: `A ${input.channel ?? "message"} draft for ${customerKey} needs review before it can send.`,
                href: "/automation/approvals",
                // The body names the customer and the href doesn't, so without
                // this the row holds their address with nothing to erase it by.
                about: customerKey,
              },
            );
          } catch (err) {
            console.error("[automation] approval notification failed:", err);
          }
        }
        return { id: row.id, inserted: true };
      }
      // Conflict — fetch the existing row's id.
      const existing = await db
        .select({ id: automationActions.id })
        .from(automationActions)
        .where(and(eq(automationActions.enrollmentId, enrollmentId), eq(automationActions.stepIndex, input.stepIndex)))
        .limit(1);
      return { id: existing[0]!.id, inserted: false };
    },
    async updateAction(actionId, patch) {
      const db = await getDb();
      await db
        .update(automationActions)
        .set({
          status: patch.status,
          messageId: patch.messageId ?? undefined,
          taskId: patch.taskId ?? undefined,
          error: patch.error ?? null,
          payload: patch.payload ?? undefined,
          sentAt: patch.sentAt ?? undefined,
        })
        .where(eq(automationActions.id, actionId));
    },
    async setWaiting(enrollmentId, nextIndex, wakeAt) {
      const db = await getDb();
      await db
        .update(automationEnrollments)
        .set({ status: "waiting", currentStepIndex: nextIndex, wakeAt, updatedAt: new Date(), lastError: null })
        .where(eq(automationEnrollments.id, enrollmentId));
    },
    async blockOnApproval(enrollmentId, stepIndex, actionId) {
      const db = await getDb();
      await db
        .update(automationEnrollments)
        .set({ status: "enrolled", currentStepIndex: stepIndex, wakeAt: null, blockedActionId: actionId, updatedAt: new Date() })
        .where(eq(automationEnrollments.id, enrollmentId));
    },
    async complete(enrollmentId) {
      const db = await getDb();
      await db
        .update(automationEnrollments)
        .set({ status: "completed", completedAt: new Date(), wakeAt: null, blockedActionId: null, updatedAt: new Date() })
        .where(eq(automationEnrollments.id, enrollmentId));
    },
    async exit(enrollmentId, reason) {
      const db = await getDb();
      await db
        .update(automationEnrollments)
        .set({ status: "exited", exitReason: reason, completedAt: new Date(), wakeAt: null, blockedActionId: null, updatedAt: new Date() })
        .where(eq(automationEnrollments.id, enrollmentId));
    },
  };
}

/* ------------------------------------------------------------------ */
/* Enrollment                                                          */
/* ------------------------------------------------------------------ */

/**
 * Candidate customer keys for a trigger (segment/event). `manual` enrolls via API, not here.
 *
 * `eventsFromAt` is the automation's switch-on moment, and is REQUIRED by the
 * store_event branch — see the comment there for why matching nothing is the
 * safe failure and matching everything is not.
 */
export async function triggerCandidates(trigger: AutomationTrigger, eventsFromAt?: Date | null): Promise<string[]> {
  if (trigger.type === "segment") {
    let criteria: SegmentCriteria | undefined = trigger.criteria;
    if (!criteria && trigger.segmentId) {
      const { rows } = await getClient().query<{ criteria: SegmentCriteria }>(
        "select criteria from segments where id = $1",
        [trigger.segmentId],
      );
      criteria = rows[0]?.criteria;
    }
    if (!criteria) return [];
    return matchingKeys(criteria);
  }
  if (trigger.type === "event") {
    if (trigger.event === "reorder_due") {
      const { rows } = await getClient().query<{ customer_key: string }>(
        "select customer_key from customer_metrics where reorder_status in ('overdue','due_soon')",
      );
      return rows.map((r) => r.customer_key);
    }
    if (trigger.event === "lifecycle_change" && trigger.toStage) {
      const { rows } = await getClient().query<{ customer_key: string }>(
        "select customer_key from customer_metrics where lifecycle_stage = $1",
        [trigger.toStage],
      );
      return rows.map((r) => r.customer_key);
    }
    if (trigger.event === "tag_added" && trigger.tag) {
      const { rows } = await getClient().query<{ customer_key: string }>(
        "select customer_key from customer_tags where tag = $1",
        [trigger.tag],
      );
      return rows.map((r) => r.customer_key);
    }
    if (trigger.event === "store_event" && trigger.storeEvent) {
      // THE `eventsFromAt` BOUND IS NOT OPTIONAL. Every other trigger here asks
      // about the present, so switching one on can only match today's state. A
      // store event is a stream and store_events keeps thirteen months — without
      // the bound, enabling "when an order is paid, thank them" would enrol every
      // customer who paid in the last year and thank them for an order they
      // placed months ago. The enrollment de-dup below stops the SECOND send,
      // never the first flood.
      //
      // No eventsFromAt means the automation predates this column: match nothing
      // rather than everything. Failing closed here costs one manual re-enable;
      // failing open costs a year of unsolicited email.
      if (!eventsFromAt) return [];
      const { rows } = await getClient().query<{ customer_key: string }>(
        `select distinct customer_key from store_events
          where event = $1
            and customer_key is not null
            and occurred_at >= $2`,
        [trigger.storeEvent, eventsFromAt.toISOString()],
      );
      return rows.map((r) => r.customer_key);
    }
  }
  if (trigger.type === "date" && trigger.date === "first_order_anniversary") {
    // Daily-tick only (shouldEnroll keeps "date" off the fast event tick).
    // ≥360 days old so this year's brand-new customers don't all "anniversary"
    // the day their metrics land.
    const keys = anniversaryKeys(new Date(), trigger.daysBefore ?? 0, DEFAULT_TZ);
    const { rows } = await getClient().query<{ customer_key: string }>(
      `select customer_key from customer_metrics
        where first_order_at is not null
          and first_order_at <= now() - interval '360 days'
          and to_char(first_order_at at time zone 'Europe/London', 'MM-DD') = any($1)`,
      [keys],
    );
    return rows.map((r) => r.customer_key);
  }
  return [];
}

/** Enroll new matching customers, deduped against active/completed rows. Returns the count enrolled. */
export async function enrollNew(a: Automation, cap = 2000): Promise<number> {
  const trigger = a.trigger as AutomationTrigger;
  if (trigger.type === "manual") return 0;
  const reEnter = "reEnter" in trigger ? Boolean(trigger.reEnter) : false;

  const candidates = await triggerCandidates(trigger, a.eventsFromAt ?? null);
  if (candidates.length === 0) return 0;

  const db = await getDb();
  // Existing rows for these candidates on this automation.
  const existing = await db
    .select({ customerKey: automationEnrollments.customerKey, status: automationEnrollments.status, enrolledAt: automationEnrollments.enrolledAt })
    .from(automationEnrollments)
    .where(and(eq(automationEnrollments.automationId, a.id), inArray(automationEnrollments.customerKey, candidates)));

  const blocked = new Set<string>();
  for (const r of existing) {
    if (r.status === "enrolled" || r.status === "waiting") blocked.add(r.customerKey);
    else if (!reEnter) blocked.add(r.customerKey); // completed/exited and re-entry off
  }
  // Date triggers: the daily tick can run more than once a day (manual runs,
  // deploys). An enrollment created TODAY blocks re-entry regardless of status,
  // so a short flow that completed this morning can't re-enroll tonight.
  if (trigger.type === "date") {
    const today = wallDateKey(new Date());
    for (const r of existing) {
      if (r.enrolledAt && wallDateKey(r.enrolledAt) === today) blocked.add(r.customerKey);
    }
  }
  const fresh = candidates.filter((k) => !blocked.has(k)).slice(0, cap);
  if (fresh.length === 0) return 0;

  // If re-entry is allowed, clear prior completed/exited rows so the unique index lets us re-insert.
  if (reEnter) {
    await db
      .delete(automationEnrollments)
      .where(
        and(
          eq(automationEnrollments.automationId, a.id),
          inArray(automationEnrollments.customerKey, fresh),
          inArray(automationEnrollments.status, ["completed", "exited"]),
        ),
      );
  }

  const now = new Date();
  await db
    .insert(automationEnrollments)
    .values(fresh.map((customerKey) => ({ automationId: a.id, customerKey, status: "enrolled" as const, currentStepIndex: 0, wakeAt: now })))
    .onConflictDoNothing({ target: [automationEnrollments.automationId, automationEnrollments.customerKey] });

  return fresh.length;
}

/* ------------------------------------------------------------------ */
/* Orchestration — called from the cron tick                          */
/* ------------------------------------------------------------------ */

export interface RunResult {
  automations: number;
  enrolled: number;
  advanced: number;
  completed: number;
  waiting: number;
  blocked: number;
  exited: number;
  errors: number;
}

/** Which triggers a cron tick may enroll for. "events" = the cheap indexed
 * event predicates only (reorder_due / lifecycle / tag) — run every 5 minutes
 * so a landing-page tag enrolls within one tick; full "all" (including
 * segment matching-key scans) stays on the daily tick. Pure, for tests. */
export type EnrollMode = "all" | "events" | "none";

export function shouldEnroll(trigger: AutomationTrigger, mode: EnrollMode): boolean {
  if (mode === "none") return false;
  if (trigger.type === "manual") return false; // manual enrolls via the API only
  if (mode === "events") return trigger.type === "event";
  return true;
}

/**
 * Build the per-tick frequency-cap checker. One grouped COUNT primes
 * `initialCounts` (sent automation messages per customer inside the window,
 * across ALL automations); the checker then increments its local copy on every
 * allow, so a customer reaching the cap MID-TICK is stopped without another
 * query. Accuracy across overlapping ticks is best-effort — the same tolerance
 * class as the FOR UPDATE SKIP LOCKED claims (worst case one extra send).
 * Exempt automations ("ignore cap") always pass and never consume budget.
 */
export function buildCapChecker(
  cfg: { maxSends: number },
  exemptIds: Set<number>,
  initialCounts: Map<string, number>,
): (automationId: number, customerKey: string) => Promise<{ ok: boolean }> {
  const counts = new Map(initialCounts);
  const max = Math.max(1, cfg.maxSends);
  return async (automationId, customerKey) => {
    if (exemptIds.has(automationId)) return { ok: true };
    const n = counts.get(customerKey) ?? 0;
    if (n >= max) return { ok: false };
    counts.set(customerKey, n + 1);
    return { ok: true };
  };
}

/** Enroll new matchers for every enabled automation, then advance all due enrollments. */
/** Minutes after which a still-'approved' (claimed) action is treated as
 * interrupted — long enough that no in-flight send is mid-way. */
const STALE_ACTION_MINUTES = 15;

/** Consecutive failed advances after which an enrollment is parked rather than
 * retried forever. Five attempts at the backoff below spans ~4 hours, which is
 * long enough to ride out a provider outage and short enough that a genuinely
 * broken journey stops pretending to be active within the same day. */
export const MAX_ADVANCE_ATTEMPTS = 5;

/** 15m, 30m, 1h, 2h, … capped at 24h. The flat 15-minute retry this replaces
 * meant a permanently-failing enrollment cost ~96 pointless attempts a day. */
export function advanceBackoffMs(attempts: number): number {
  return Math.min(15 * 60_000 * 2 ** Math.max(0, attempts - 1), 24 * 60 * 60_000);
}

/**
 * Actions claimed for auto-send (status 'approved') but never flipped to
 * sent/failed/skipped — the function died between the claim and the provider
 * call. Fail them closed so they're visible and counted, and never silently
 * auto-resent (mirrors campaigns/engine.ts `recoverStale`). 'approved' is only
 * ever a transient in-request state in both the auto-send and human-approval
 * paths, so a stale one is unambiguously interrupted. Best-effort; never throws.
 */
async function recoverStaleActions(): Promise<number> {
  try {
    const { rows } = await getClient().query<{ id: number }>(
      // Staleness is judged from the CLAIM time: claimed_at for human approvals
      // (stamped by approveAction), created_at for engine auto-sends (their row
      // is inserted at claim time). Reaping on bare created_at failed a
      // just-approved days-old draft mid-send (audit G2).
      `UPDATE automation_actions SET status = 'failed', error = 'interrupted'
        WHERE status = 'approved' AND sent_at IS NULL
          AND coalesce(claimed_at, created_at) < now() - interval '${STALE_ACTION_MINUTES} minutes'
        RETURNING id`,
    );
    return rows.length;
  } catch (err) {
    console.error("[automation] recoverStaleActions failed:", err);
    return 0;
  }
}

/**
 * Unblock enrollments stranded on a TERMINAL action. `approveAction` clears
 * `blockedActionId` on its happy/skip paths — but if the function dies mid-send,
 * the reaper above flips the action to failed while the enrollment stays parked,
 * and the advance query (isNull(blockedActionId)) then skips it on every future
 * tick, forever. This sweep resumes any enrollment whose blocking action already
 * reached a terminal status, mirroring store.ts unblockEnrollment's cursor rules
 * (advance past the step, honouring a canvas jump; negative → END_JUMP).
 * Best-effort; never throws.
 */
export async function recoverBlockedEnrollments(): Promise<number> {
  try {
    const { rows } = await getClient().query<{
      action_id: number;
      automation_id: number;
      step_index: number;
      enrollment_id: number;
    }>(
      `SELECT a.id AS action_id, a.automation_id, a.step_index, e.id AS enrollment_id
         FROM automation_enrollments e
         JOIN automation_actions a ON a.id = e.blocked_action_id
        WHERE e.blocked_action_id IS NOT NULL
          AND a.status IN ('failed', 'skipped', 'sent')
        LIMIT 50`,
    );
    if (!rows.length) return 0;
    const db = await getDb();
    const autoIds = [...new Set(rows.map((r) => r.automation_id))];
    const autos = await db
      .select({ id: automations.id, steps: automations.steps })
      .from(automations)
      .where(inArray(automations.id, autoIds));
    const stepsById = new Map(autos.map((a) => [a.id, (a.steps ?? []) as AutomationStep[]]));
    let n = 0;
    for (const r of rows) {
      const steps = stepsById.get(r.automation_id) ?? [];
      let resume = steps[r.step_index]?.next ?? r.step_index + 1;
      if (resume < 0) resume = END_JUMP;
      // Guard on blocked_action_id so a concurrent approveAction (which clears it
      // as a separate statement) can't have us rewind an enrollment it already
      // advanced — only unblock rows STILL parked on this exact action.
      const upd = await db
        .update(automationEnrollments)
        .set({ status: "enrolled", currentStepIndex: resume, wakeAt: new Date(), blockedActionId: null, updatedAt: new Date() })
        .where(and(eq(automationEnrollments.id, r.enrollment_id), eq(automationEnrollments.blockedActionId, r.action_id)))
        .returning({ id: automationEnrollments.id });
      n += upd.length;
    }
    return n;
  } catch (err) {
    console.error("[automation] recoverBlockedEnrollments failed:", err);
    return 0;
  }
}

export async function runDueAutomations(
  opts: { maxEnrollPerAutomation?: number; maxAdvances?: number; enroll?: EnrollMode; budgetMs?: number } = {},
): Promise<RunResult> {
  const maxAdvances = opts.maxAdvances ?? 500;
  const enrollMode = opts.enroll ?? "all";
  // Wall-clock bound, mirroring runDueCampaigns. `maxAdvances` bounds the ROW
  // COUNT but not the TIME: 500 advances that each send are minutes of work, and
  // the daily /api/cron runs several more steps AFTER this one (error-log purge,
  // Google Calendar + Tasks sync). Overrunning there isn't a caught error — the
  // platform kills the function, which skips every per-step try/catch and logs
  // nothing, so those later steps silently never ran. Leaving the rest undone is
  // fine; the next tick resumes from the same due set.
  const deadline = opts.budgetMs != null ? Date.now() + opts.budgetMs : null;
  const outOfTime = () => deadline != null && Date.now() > deadline;
  const res: RunResult = { automations: 0, enrolled: 0, advanced: 0, completed: 0, waiting: 0, blocked: 0, exited: 0, errors: 0 };

  const recovered = await recoverStaleActions();
  if (recovered > 0) console.warn(`[automation] recovered ${recovered} stale action(s)`);
  const unblocked = await recoverBlockedEnrollments();
  if (unblocked > 0) console.warn(`[automation] unblocked ${unblocked} enrollment(s) stranded on terminal actions`);

  const systemUser = await systemUserId();
  if (systemUser == null) return res; // no admin → nothing can act

  const db = await getDb();
  const enabled = await db.select().from(automations).where(eq(automations.enabled, true));
  res.automations = enabled.length;
  const byId = new Map(enabled.map((a) => [a.id, a]));

  // 1) Enroll (mode-filtered — segment scans stay off the fast tick)
  for (const a of enabled) {
    if (outOfTime()) {
      console.warn("[automation] enroll pass hit its time budget — remaining automations resume next tick");
      break;
    }
    if (!shouldEnroll(a.trigger as AutomationTrigger, enrollMode)) continue;
    try {
      res.enrolled += await enrollNew(a, opts.maxEnrollPerAutomation);
    } catch (err) {
      res.errors++;
      console.error(`[automation] enroll failed for #${a.id}:`, err);
    }
  }

  // 2) Advance due enrollments. NB: on the neon-http autocommit driver the FOR
  //    UPDATE SKIP LOCKED lock releases as soon as the SELECT returns, so
  //    overlapping ticks CAN pick the same enrollments — double-processing is
  //    prevented not by this lock but by the per-step claim-first unique index
  //    (auto_action_dedupe) in recordAction. The lock is a best-effort narrower.
  const enabledIds = enabled.map((a) => a.id);
  if (enabledIds.length > 0) {
    const due = await db
      .select()
      .from(automationEnrollments)
      .where(
        and(
          inArray(automationEnrollments.automationId, enabledIds),
          inArray(automationEnrollments.status, ["enrolled", "waiting"]),
          or(isNull(automationEnrollments.wakeAt), lte(automationEnrollments.wakeAt, new Date())),
          // Skip enrollments parked awaiting approval — they can't advance until
          // a human approves/skips (which clears blockedActionId), and if left in
          // the due set they'd re-block every tick and exhaust the advance budget,
          // starving genuinely-due waiting timers.
          isNull(automationEnrollments.blockedActionId),
        ),
      )
      .orderBy(sql`${automationEnrollments.wakeAt} asc nulls first`)
      .limit(maxAdvances)
      .for("update", { skipLocked: true });

    // Goal + exit-rule sets: ONE matching-keys scan per rule-bearing automation
    // that has due enrollments this tick (never a per-enrollment query).
    const goalSets = new Map<number, Set<string>>();
    const exitSets = new Map<number, Set<string>>();
    // Automations whose goal or exit rule could not be evaluated this tick.
    //
    // FAILING TO WORK OUT WHO MUST *NOT* BE MESSAGED IS NOT PERMISSION TO
    // MESSAGE EVERYONE. Both lookups below end in `?? false`, so a missing set
    // used to read as "nobody matches the suppression rule" and every due
    // enrollment advanced — the exit rule is literally labelled "Guardrails:
    // exit rule (suppression)" in the builder, and it would still show as On.
    //
    // This is not only a transient risk. matchingKeys() throws deterministically
    // on `Unknown segment field` (segments/evaluate.ts), so a rule saved against
    // a field that was later renamed throws on EVERY tick: the guardrail is
    // permanently off, and the only trace is a console line.
    //
    // So: skip the whole automation for this tick instead. It costs at most one
    // tick of latency, and it can never message someone the operator asked to be
    // pulled out.
    const ruleFailed = new Set<number>();
    for (const automationId of new Set(due.map((e) => e.automationId))) {
      const a = byId.get(automationId);
      const criteria = a?.goal?.criteria;
      if (criteria) {
        try {
          goalSets.set(automationId, new Set(await matchingKeys(criteria)));
        } catch (err) {
          ruleFailed.add(automationId);
          console.error(`[automation] goal evaluation failed for #${automationId} (deferring it this tick):`, err);
        }
      }
      const exitCriteria = a?.exitRule?.criteria;
      if (exitCriteria) {
        try {
          exitSets.set(automationId, new Set(await matchingKeys(exitCriteria)));
        } catch (err) {
          ruleFailed.add(automationId);
          console.error(`[automation] exit-rule evaluation failed for #${automationId} (deferring it this tick):`, err);
        }
      }
    }

    const prefs = await getProjectPreferences();
    const windowCfg: SendWindowConfig = {
      timezone: prefs.timezone || DEFAULT_TZ,
      workingDays: prefs.workingDays,
      quietHours: prefs.quietHours?.enabled ? { start: prefs.quietHours.start, end: prefs.quietHours.end } : null,
    };
    const deps = defaultDeps(systemUser, (d, ctx) => shapeSendTime(d, windowCfg, ctx), windowCfg.timezone);
    deps.goalMet = (automationId, customerKey) => goalSets.get(automationId)?.has(customerKey) ?? false;
    deps.exitRuleMet = (automationId, customerKey) => exitSets.get(automationId)?.has(customerKey) ?? false;
    if (prefs.frequencyCap?.enabled && due.length > 0) {
      const keys = [...new Set(due.map((e) => e.customerKey))];
      const since = new Date(Date.now() - prefs.frequencyCap.periodDays * 86_400_000);
      const { rows } = await getClient().query<{ customer_key: string; n: number }>(
        `select customer_key, count(*)::int as n
           from automation_actions
          where kind = 'send' and status = 'sent' and sent_at >= $1 and customer_key = any($2)
          group by customer_key`,
        [since, keys],
      );
      const exempt = new Set(enabled.filter((a) => a.capExempt).map((a) => a.id));
      deps.checkFrequencyCap = buildCapChecker(
        { maxSends: prefs.frequencyCap.maxSends },
        exempt,
        new Map(rows.map((r) => [r.customer_key, r.n])),
      );
    }
    for (const e of due) {
      if (outOfTime()) {
        console.warn(`[automation] advance pass hit its time budget after ${res.advanced} — the rest resume next tick`);
        break;
      }
      const a = byId.get(e.automationId);
      if (!a) continue;
      // Its goal or suppression rule wouldn't evaluate — see ruleFailed above.
      // Counted as an error so the tick reports it rather than looking idle.
      if (ruleFailed.has(e.automationId)) {
        res.errors++;
        continue;
      }
      try {
        const outcome = await advanceEnrollment(e, a, deps);
        res.advanced++;
        // Clear the failure streak — the counter is CONSECUTIVE failures, so a
        // transient provider blip must not accumulate towards the cap across
        // days of otherwise-healthy ticks.
        if ((e.attempts ?? 0) > 0) {
          await db
            .update(automationEnrollments)
            .set({ attempts: 0 })
            .where(eq(automationEnrollments.id, e.id));
        }
        if (outcome.outcome === "completed") res.completed++;
        else if (outcome.outcome === "waiting") res.waiting++;
        else if (outcome.outcome === "blocked") res.blocked++;
        else if (outcome.outcome === "exited") res.exited++;
      } catch (err) {
        res.errors++;
        // A failing enrollment used to retry every 15 minutes indefinitely: no
        // attempt counter, no terminal state, and — alone among the catches in
        // this file — no log at all. The error went to `lastError`, a column no
        // page, route or alert reads. A canvas edit that made advanceEnrollment
        // throw would wedge those customers mid-journey forever while the stats
        // kept counting them as healthy active enrollments.
        //
        // Logged so the error-spike watchdog can see it, backed off harder each
        // time, and parked terminally after MAX_ADVANCE_ATTEMPTS so it drops out
        // of the due set and shows up as what it is.
        const attempts = (e.attempts ?? 0) + 1;
        const dead = attempts >= MAX_ADVANCE_ATTEMPTS;
        console.error(
          `[automation] advance failed for enrollment #${e.id} (automation #${e.automationId}, attempt ${attempts}${dead ? ", giving up" : ""}):`,
          err,
        );
        await db
          .update(automationEnrollments)
          .set({
            lastError: err instanceof Error ? err.message : String(err),
            attempts,
            ...(dead
              ? { status: "exited" as const, exitReason: "failed", completedAt: new Date(), wakeAt: null }
              : { wakeAt: new Date(Date.now() + advanceBackoffMs(attempts)) }),
            updatedAt: new Date(),
          })
          .where(eq(automationEnrollments.id, e.id));
      }
    }
  }

  // 3) Refresh stat caches.
  await refreshStats(enabledIds);
  return res;
}

/** Recompute the cheap per-automation counters from the source tables. */
export async function refreshStats(automationIds: number[]): Promise<void> {
  if (automationIds.length === 0) return;
  const c = getClient();
  await c.query(
    `update automations a set
       enrolled_count = coalesce((select count(*) from automation_enrollments e where e.automation_id = a.id), 0),
       completed_count = coalesce((select count(*) from automation_enrollments e where e.automation_id = a.id and e.status = 'completed'), 0),
       pending_count = coalesce((select count(*) from automation_actions ac where ac.automation_id = a.id and ac.status = 'pending_approval'), 0),
       exited_count = coalesce((select count(*) from automation_enrollments e where e.automation_id = a.id and e.status = 'exited'), 0),
       last_run_at = now()
     where a.id = any($1)`,
    [automationIds],
  );
}
