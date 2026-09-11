/** Server-side CRUD + approval operations for automations. Routes stay thin. */
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { getClient, getDb } from "@/db";
import { automations, automationEnrollments, automationActions, automationStepDesigns, messages } from "@/db/schema";
import type { Automation, AutomationAction } from "@/db/schema";
import { sendEmail, sendToCustomer } from "@/lib/messaging";
import { canContact } from "@/lib/messaging/consent";
import { decorateAutomationEmail } from "@/lib/messaging/email-tracking";
import { looksLikeHtml } from "@/lib/html";
import { publicBaseUrl } from "@/lib/settings";
import { matchingKeys, matchesKey } from "@/lib/segments/evaluate";
import type { SegmentCriteria } from "@/lib/segments/types";
import { resolveRecipient } from "@/lib/automation/engine";
import { END_JUMP, type AutomationTrigger, type AutomationStep, type ActionPayload, type AutomationCanvas, type AutomationGoal, type AutomationExitRule } from "@/lib/automation/types";
import { getProjectPreferences } from "@/lib/crm/project-preferences";
import { compileCanvas, linearToCanvas, patchNodeContent } from "@/lib/automation/graph";

export interface AutomationInput {
  name: string;
  description?: string | null;
  trigger: AutomationTrigger;
  steps: AutomationStep[];
  goal?: AutomationGoal | null;
  /** When true, derive + store a canvas from the steps (recipes use this so the
   * new automation opens straight into the visual builder). */
  withCanvas?: boolean;
}

/** Light shape validation — rejects obviously malformed trigger/steps. */
export function validateInput(b: Partial<AutomationInput>): string | null {
  if (!b.name || !b.name.trim()) return "Name is required.";
  if (!b.trigger || typeof b.trigger !== "object" || !("type" in b.trigger)) return "A trigger is required.";
  const t = b.trigger.type;
  if (t !== "segment" && t !== "event" && t !== "manual" && t !== "date") return "Unknown trigger type.";
  if (!Array.isArray(b.steps)) return "Steps must be a list.";
  for (const s of b.steps) {
    if (!s || typeof s !== "object" || !("kind" in s)) return "Each step needs a kind.";
    if (s.kind === "send_message" && !s.channel) return "Each message step needs a channel.";
  }
  return null;
}

export async function listAutomations(): Promise<Automation[]> {
  const db = await getDb();
  return db.select().from(automations).orderBy(desc(automations.updatedAt));
}

export async function getAutomation(id: number): Promise<Automation | null> {
  const db = await getDb();
  const [row] = await db.select().from(automations).where(eq(automations.id, id)).limit(1);
  return row ?? null;
}

export async function createAutomation(input: AutomationInput, userId: number): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .insert(automations)
    .values({
      name: input.name.trim(),
      description: input.description?.trim() || null,
      trigger: input.trigger,
      steps: input.steps,
      // Recipes ship a canvas so they open in the visual builder; the linear
      // layout is derived from the steps (the engine still runs `steps`).
      canvas: input.withCanvas && input.steps.length ? linearToCanvas(input.steps) : null,
      goal: input.goal ?? null,
      createdBy: userId,
    })
    .returning({ id: automations.id });
  return row!.id;
}

export type AutomationPatch = Partial<{
  name: string;
  description: string | null;
  enabled: boolean;
  autoSend: boolean;
  trigger: AutomationTrigger;
  steps: AutomationStep[];
  /** Canvas graph from the visual builder — compiled to steps on save. */
  canvas: AutomationCanvas | null;
  /** Conversion goal — editable live (doesn't touch the compiled steps). */
  goal: AutomationGoal | null;
  /** Exit rule (suppression) — editable live, same class as goal edits. */
  exitRule: AutomationExitRule | null;
  /** Opt this automation out of the project-wide frequency cap. */
  capExempt: boolean;
}>;

/** Thrown when a canvas fails validation — the route surfaces it as a 400. */
export class CanvasError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = "CanvasError";
  }
}

/** Drop canvas-compiled jump fields (next/trueNext/falseNext) so linear-saved
 * steps execute by order (index+1) and honour each condition's onFalse. */
export function stripLinearJumps(steps: AutomationStep[]): AutomationStep[] {
  return steps.map((s) => {
    const copy: AutomationStep & { next?: number; trueNext?: number; falseNext?: number } = { ...s };
    delete copy.next;
    // Both conditions AND splits route on trueNext/falseNext — strip both so a
    // linear/Sequence-tab save can't leave stale canvas jumps that misroute
    // (a split's stale falseNext=-1 would end the flow early, for example).
    if (copy.kind === "condition" || copy.kind === "split") {
      delete copy.trueNext;
      delete copy.falseNext;
    }
    return copy;
  });
}

/** Compiled routing fields — never part of a step's "content". */
const JUMP_FIELDS = ["next", "trueNext", "falseNext"] as const;

/** True when `next` is a valid APPEND of `prev`: every existing step keeps its
 * content AND its real routing, and the only permitted change is redirecting a
 * previously-terminal (END_JUMP) branch into a newly-appended step (index ≥
 * prev.length). This is exactly what the canvas does when you add a step to a
 * running automation (it only rewrites a tail's END jump), so those saves are
 * allowed; re-orders, deletions, content edits, and redirecting an existing real
 * route are all still refused. A pure JSON-prefix compare can't express this —
 * appending in the compiled model necessarily rewrites the previous tail's jump. */
export function isAppendOnly(prev: AutomationStep[], next: AutomationStep[]): boolean {
  if (next.length < prev.length) return false;
  const content = (s: AutomationStep) => {
    const c = { ...(s as unknown as Record<string, unknown>) };
    for (const f of JUMP_FIELDS) delete c[f];
    return JSON.stringify(c);
  };
  for (let i = 0; i < prev.length; i++) {
    const p = prev[i] as unknown as Record<string, unknown>;
    const n = next[i] as unknown as Record<string, unknown>;
    if (content(prev[i]) !== content(next[i])) return false;
    for (const f of JUMP_FIELDS) {
      const pv = p[f] as number | undefined;
      const nv = n[f] as number | undefined;
      if (pv === nv) continue;
      // The one allowed change: a terminal (END) branch now flows into an
      // appended step. Any other jump change is a reorder/redirect → refuse.
      if (!(pv === END_JUMP && typeof nv === "number" && nv >= prev.length)) return false;
    }
  }
  return true;
}

export async function updateAutomation(id: number, patch: AutomationPatch): Promise<void> {
  const db = await getDb();
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.name !== undefined) set.name = patch.name.trim();
  if (patch.description !== undefined) set.description = patch.description?.trim() || null;
  if (patch.enabled !== undefined) {
    set.enabled = patch.enabled;
    // Stamp the store-event horizon on every switch-ON, including a re-enable.
    //
    // Store-event triggers read a thirteen-month stream, so without a horizon
    // switching one on would enrol everyone it ever matched and message them
    // about orders placed months ago. Re-stamping on re-enable matters just as
    // much as the first time: an automation paused for a fortnight must not
    // catch up on the fortnight it slept through.
    //
    // Only when it actually transitions on — a PATCH that sets enabled:true on
    // an already-enabled automation must not move the horizon forward and skip
    // events that arrived in between.
    if (patch.enabled) {
      const [current] = await db.select({ enabled: automations.enabled }).from(automations).where(eq(automations.id, id));
      if (current && !current.enabled) set.eventsFromAt = new Date();
    }
  }
  if (patch.autoSend !== undefined) set.autoSend = patch.autoSend;
  if (patch.trigger !== undefined) set.trigger = patch.trigger;
  // Goal / exit-rule / cap edits are safe mid-flow — they never change the
  // compiled step indices, so they bypass the append-only lock below.
  if (patch.goal !== undefined) set.goal = patch.goal;
  if (patch.exitRule !== undefined) set.exitRule = patch.exitRule;
  if (patch.capExempt !== undefined) set.capExempt = patch.capExempt;
  if (patch.canvas !== undefined && patch.canvas !== null) {
    // Canvas saves are authoritative: compile server-side and store BOTH the
    // graph (for the editor) and the executable steps. Never trust a
    // client-compiled step array alongside a canvas.
    const { steps, errors } = compileCanvas(patch.canvas);
    if (errors.length) throw new CanvasError(errors.map((e) => e.message).join(" "));
    set.canvas = patch.canvas;
    set.steps = steps;
  } else if (patch.steps !== undefined) {
    // Linear-builder save: steps win, any stale canvas is dropped (it will be
    // re-derived from the steps the next time the canvas tab opens). The linear
    // builder shows a plain top-to-bottom list and cannot maintain canvas jump
    // indices, so strip them — otherwise re-ordering/deleting a canvas-built
    // automation on the Sequence tab would leave stale trueNext/falseNext/next
    // pointing at the wrong steps, misrouting every future enrollment.
    set.steps = stripLinearJumps(patch.steps);
    set.canvas = null;
  }

  // Enrollments address the compiled steps by integer index. If a save changes
  // the shape of the executable steps (re-order, insert, delete) while customers
  // are mid-flow, those indices would point at different steps — a silent
  // misfire. Appending steps at the end is safe (existing indices unchanged);
  // anything else is refused while there are active enrollments.
  if (set.steps !== undefined) {
    const nextSteps = set.steps as AutomationStep[];
    const [current] = await db.select({ steps: automations.steps }).from(automations).where(eq(automations.id, id)).limit(1);
    const prev = current?.steps ?? [];
    const appendOnly = isAppendOnly(prev, nextSteps);
    if (!appendOnly) {
      const [row] = await db
        .select({ active: sql<number>`count(*)::int` })
        .from(automationEnrollments)
        .where(
          and(
            eq(automationEnrollments.automationId, id),
            inArray(automationEnrollments.status, ["enrolled", "waiting"]),
          ),
        );
      const active = row?.active ?? 0;
      if (active > 0) {
        throw new CanvasError(
          `This automation has ${active} customer${active === 1 ? "" : "s"} mid-flow. Re-ordering or removing steps would misfire their runs — add steps at the end, or duplicate the automation to restructure it.`,
        );
      }
    }
  }

  await db.update(automations).set(set).where(eq(automations.id, id));

  // A canvas save may have dropped nodes — remove their design docs so a later
  // node with a recycled id can't inherit a stale design. (Only unlocked saves
  // can remove nodes; the content lane never changes the node set.)
  if (patch.canvas !== undefined && patch.canvas !== null) {
    const keep = patch.canvas.nodes.map((n) => n.id);
    await db
      .delete(automationStepDesigns)
      .where(
        keep.length
          ? and(eq(automationStepDesigns.automationId, id), sql`${automationStepDesigns.nodeId} <> ALL(${keep})`)
          : eq(automationStepDesigns.automationId, id),
      );
  }
}

export async function deleteAutomation(id: number): Promise<void> {
  const db = await getDb();
  await db.delete(automationStepDesigns).where(eq(automationStepDesigns.automationId, id));
  await db.delete(automationActions).where(eq(automationActions.automationId, id));
  await db.delete(automationEnrollments).where(eq(automationEnrollments.automationId, id));
  await db.delete(automations).where(eq(automations.id, id));
}

/* ------------------------------------------------------------------ */
/* Email-designer content lane (per-node subject/body edits)           */
/* ------------------------------------------------------------------ */

/**
 * Patch ONE send node's content and persist canvas + recompiled steps.
 *
 * This deliberately bypasses updateAutomation's append-only lock the same way
 * `goal` does (see the comment there): patchNodeContent can only change
 * subject/body/designed on an existing node, so the compiled steps keep their
 * length, kinds and jumps — enrollments mid-flow keep addressing the same
 * steps. A defense-in-depth diff assert makes that guarantee explicit before
 * anything is written: if compiled output differs from the stored steps in
 * anything but content at ONE index, we refuse rather than risk a misroute.
 */
export async function updateStepContent(
  automationId: number,
  nodeId: string,
  patch: { subject?: string; body?: string; designed?: boolean },
): Promise<void> {
  const db = await getDb();
  const [a] = await db.select().from(automations).where(eq(automations.id, automationId));
  if (!a) throw new CanvasError("Automation not found");
  if (!a.canvas) throw new CanvasError("This automation has no canvas — open it in the visual builder first.");

  const { canvas, steps } = patchNodeContent(a.canvas, nodeId, patch);

  const stored = (a.steps ?? []) as AutomationStep[];
  if (stored.length !== steps.length) {
    throw new CanvasError("Step layout changed — save the canvas before editing content.");
  }
  for (let i = 0; i < steps.length; i++) {
    const before = stored[i] as unknown as Record<string, unknown>;
    const after = steps[i] as unknown as Record<string, unknown>;
    if (before.kind !== after.kind || before.next !== after.next || before.trueNext !== after.trueNext || before.falseNext !== after.falseNext) {
      throw new CanvasError("Step layout changed — save the canvas before editing content.");
    }
    if (before.kind === "send_message") continue; // content fields may differ
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      throw new CanvasError("Unexpected step change — save the canvas before editing content.");
    }
  }

  await db.update(automations).set({ canvas, steps, updatedAt: new Date() }).where(eq(automations.id, automationId));
}

export async function getStepDesign(automationId: number, nodeId: string) {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(automationStepDesigns)
    .where(and(eq(automationStepDesigns.automationId, automationId), eq(automationStepDesigns.nodeId, nodeId)));
  return row ?? null;
}

export async function upsertStepDesign(
  automationId: number,
  nodeId: string,
  designDoc: unknown,
  userId: number | null,
): Promise<void> {
  const db = await getDb();
  await db
    .insert(automationStepDesigns)
    .values({ automationId, nodeId, designDoc, updatedBy: userId, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: [automationStepDesigns.automationId, automationStepDesigns.nodeId],
      set: { designDoc, updatedBy: userId, updatedAt: new Date() },
    });
}

/* ------------------------------------------------------------------ */
/* Manual enrollment                                                   */
/* ------------------------------------------------------------------ */

export async function manualEnroll(
  automationId: number,
  sel: { customerKeys?: string[]; segmentId?: number; criteria?: SegmentCriteria },
): Promise<number> {
  let keys: string[] = [];
  if (sel.customerKeys?.length) keys = sel.customerKeys;
  else if (sel.criteria) keys = await matchingKeys(sel.criteria);
  else if (sel.segmentId) {
    const { rows } = await getClient().query<{ criteria: SegmentCriteria }>(
      "select criteria from segments where id = $1",
      [sel.segmentId],
    );
    if (rows[0]?.criteria) keys = await matchingKeys(rows[0].criteria);
  }
  if (keys.length === 0) return 0;

  const db = await getDb();
  // Don't re-enroll customers who are already active in this automation.
  const active = await db
    .select({ customerKey: automationEnrollments.customerKey })
    .from(automationEnrollments)
    .where(
      and(
        eq(automationEnrollments.automationId, automationId),
        inArray(automationEnrollments.customerKey, keys),
        inArray(automationEnrollments.status, ["enrolled", "waiting"]),
      ),
    );
  const skip = new Set(active.map((r) => r.customerKey));
  const fresh = keys.filter((k) => !skip.has(k));
  if (fresh.length === 0) return 0;

  const now = new Date();
  const insertedRows = await db
    .insert(automationEnrollments)
    .values(fresh.map((customerKey) => ({ automationId, customerKey, status: "enrolled" as const, currentStepIndex: 0, wakeAt: now })))
    .onConflictDoNothing({ target: [automationEnrollments.automationId, automationEnrollments.customerKey] })
    .returning({ id: automationEnrollments.id });
  // Report rows we ACTUALLY inserted, not fresh.length: a contact with a prior
  // completed/exited row still holds the unique key, so onConflictDoNothing skips it —
  // counting fresh.length would over-report a silent no-op.
  return insertedRows.length;
}

/* ------------------------------------------------------------------ */
/* Monitoring + approval queue                                         */
/* ------------------------------------------------------------------ */

export interface EnrollmentView {
  id: number;
  customerKey: string;
  name: string | null;
  status: string;
  currentStepIndex: number;
  wakeAt: string | null;
  enrolledAt: string | null;
}

export async function listEnrollments(automationId: number, limit = 200): Promise<EnrollmentView[]> {
  const { rows } = await getClient().query<EnrollmentView>(
    `select e.id, e.customer_key as "customerKey",
            coalesce(nullif(trim(coalesce(cm.first_name,'')||' '||coalesce(cm.last_name,'')),''), cm.email) as name,
            e.status, e.current_step_index as "currentStepIndex",
            e.wake_at as "wakeAt", e.enrolled_at as "enrolledAt"
       from automation_enrollments e
       left join customer_metrics cm on cm.customer_key = e.customer_key
      where e.automation_id = $1
      order by e.updated_at desc
      limit $2`,
    [automationId, limit],
  );
  return rows;
}

export interface PendingActionView {
  id: number;
  automationId: number;
  /** The flow that drafted this. The approvals PAGE prints it on every card —
   * the queue is deliberately not grouped, so each card has to be readable on
   * its own. The builder's Approvals panel hides it: there the flow is the
   * page's subject already. */
  automationName: string;
  /** Cap exemption of the drafting flow, so the approvals queue can suppress a
   * "over the frequency cap" prediction that would never actually fire. */
  capExempt: boolean;
  customerKey: string;
  name: string | null;
  /** Clinic / business name. Preferred over the person for the card's recipient
   * label — same company-then-person precedence the daily briefing uses. */
  company: string | null;
  channel: string | null;
  stepIndex: number;
  payload: ActionPayload;
  createdAt: string | null;
}

export async function listPendingActions(automationId?: number): Promise<PendingActionView[]> {
  const params: unknown[] = [];
  let where = "ac.status = 'pending_approval'";
  if (automationId) {
    params.push(automationId);
    where += ` and ac.automation_id = $${params.length}`;
  }
  const { rows } = await getClient().query<PendingActionView>(
    `select ac.id, ac.automation_id as "automationId", a.name as "automationName",
            a.cap_exempt as "capExempt", ac.customer_key as "customerKey",
            coalesce(nullif(trim(coalesce(cm.first_name,'')||' '||coalesce(cm.last_name,'')),''), cm.email) as name,
            cc.company,
            ac.channel, ac.step_index as "stepIndex", ac.payload, ac.created_at as "createdAt"
       from automation_actions ac
       join automations a on a.id = ac.automation_id
       left join customer_metrics cm on cm.customer_key = ac.customer_key
       left join customer_contact cc on cc.customer_key = ac.customer_key
      where ${where}
      -- id asc is the stability tiebreak, not decoration: the queue is meant to
      -- be cleared top to bottom, and two drafts stamped in the same engine tick
      -- would otherwise swap places on every refresh.
      order by ac.created_at asc, ac.id asc`,
    params,
  );
  return rows;
}

export async function pendingApprovalCount(): Promise<number> {
  const { rows } = await getClient().query<{ n: number }>(
    "select count(*)::int n from automation_actions where status = 'pending_approval'",
  );
  return rows[0]?.n ?? 0;
}

async function getAction(actionId: number): Promise<AutomationAction | null> {
  const db = await getDb();
  const [row] = await db.select().from(automationActions).where(eq(automationActions.id, actionId)).limit(1);
  return row ?? null;
}

/** Resume the enrollment after its blocked send is resolved: continue past the
 * step, honouring a canvas-compiled jump (`next`) when present. END_JUMP (-1)
 * parks the cursor past the end so the next tick completes the enrollment.
 * (The engine's recoverBlockedEnrollments sweep mirrors these cursor rules for
 * enrollments stranded on terminal actions — keep the two in lockstep.) */
async function unblockEnrollment(action: AutomationAction): Promise<void> {
  const db = await getDb();
  const automation = await getAutomation(action.automationId);
  const steps = (automation?.steps ?? []) as AutomationStep[];
  const blocked = steps[action.stepIndex];
  let resume = blocked?.next ?? action.stepIndex + 1;
  // Terminal (END_JUMP) → park at END_JUMP, not steps.length: the shared positional
  // sentinel would let a later append pull this finished enrollment into a new step.
  if (resume < 0) resume = END_JUMP;
  await db
    .update(automationEnrollments)
    .set({ status: "enrolled", currentStepIndex: resume, wakeAt: new Date(), blockedActionId: null, updatedAt: new Date() })
    // Guard on blocked_action_id: if the engine's recovery sweep already unblocked
    // this enrollment (a crash/interrupt race) and it has since advanced, this
    // late cleanup must be a no-op, not rewind the cursor back to `resume`.
    .where(and(eq(automationEnrollments.id, action.enrollmentId), eq(automationEnrollments.blockedActionId, action.id)));
}

/** `outcome` distinguishes the two very different ways an approval fails to
 * send: SKIPPED means a policy check (goal, exit rule, consent, cap, missing
 * address) resolved the draft without delivering, which is the system working;
 * anything else is a genuine failure. The bulk route tallies them separately —
 * "3 sent · 2 skipped" and "3 sent · 2 failed" are not the same morning. */
export type ApproveResult = { ok: true } | { ok: false; error: string; outcome?: "skipped" };

/** Approve a pending send: re-check consent, send, log, then resume the flow. */
export async function approveAction(actionId: number, userId: number): Promise<ApproveResult> {
  const action = await getAction(actionId);
  if (!action) return { ok: false, error: "Action not found." };
  if (action.status !== "pending_approval") return { ok: false, error: "This action was already handled." };
  const db = await getDb();
  const channel = action.channel;
  if (action.kind !== "send" || !channel) return { ok: false, error: "Not a sendable action." };

  // Atomically claim the action before sending. Two concurrent approvals (a
  // double-click, or two managers) would both pass the pending_approval check
  // above and both reach the send, delivering the message twice. Only the
  // request whose UPDATE actually flips pending_approval -> approved proceeds.
  const claimed = await db
    .update(automationActions)
    // claimedAt: the reaper judges staleness from the CLAIM time — judging from
    // created_at made a just-approved days-old draft instantly "stale" (audit G2).
    .set({ status: "approved", approvedBy: userId, claimedAt: new Date() })
    .where(and(eq(automationActions.id, actionId), eq(automationActions.status, "pending_approval")))
    .returning({ id: automationActions.id, payload: automationActions.payload });
  if (!claimed.length) return { ok: false, error: "This action was already handled." };

  // Use the payload AS OF the claim, not the copy loaded before it — an edit that
  // committed between the initial load and the claim would otherwise send stale
  // pre-edit content while the edit reported success (audit #15).
  const payload = (claimed[0].payload ?? action.payload) as ActionPayload;

  // §goal — a conversion goal means "stop messaging them once they've converted".
  // The engine enforces this at tick time, but an approval-gated send is dispatched
  // here, OUTSIDE the tick (the enrollment is parked on blockedActionId and excluded
  // from the due set), so nothing re-checks the goal. Re-check it before delivering:
  // if the customer met the goal while the send was awaiting approval, skip it and
  // exit the enrollment as a conversion rather than message someone who converted.
  const automation = await getAutomation(action.automationId);
  if (automation?.goal?.criteria && (await matchesKey(automation.goal.criteria, action.customerKey))) {
    await db
      .update(automationActions)
      .set({ status: "skipped", approvedBy: userId, payload: { ...payload, reason: "goal_met" } })
      .where(eq(automationActions.id, actionId));
    await db
      .update(automationEnrollments)
      .set({ status: "exited", exitReason: "goal_met", completedAt: new Date(), wakeAt: null, blockedActionId: null, updatedAt: new Date() })
      .where(and(eq(automationEnrollments.id, action.enrollmentId), eq(automationEnrollments.blockedActionId, action.id)));
    return { ok: false, error: "Customer already met the automation's goal — skipped.", outcome: "skipped" };
  }

  // §exit rule — same out-of-tick blind spot as the goal above. Re-check AFTER
  // the goal (a customer matching both exits as a conversion, handled above):
  // if they now match the suppression rule, skip the send and exit the flow.
  if (automation?.exitRule?.criteria && (await matchesKey(automation.exitRule.criteria, action.customerKey))) {
    await db
      .update(automationActions)
      .set({ status: "skipped", approvedBy: userId, payload: { ...payload, reason: "exit_rule" } })
      .where(eq(automationActions.id, actionId));
    await db
      .update(automationEnrollments)
      .set({ status: "exited", exitReason: "exit_rule", completedAt: new Date(), wakeAt: null, blockedActionId: null, updatedAt: new Date() })
      .where(and(eq(automationEnrollments.id, action.enrollmentId), eq(automationEnrollments.blockedActionId, action.id)));
    return { ok: false, error: "Customer matches the automation's exit rule — skipped.", outcome: "skipped" };
  }

  const gate = await canContact(action.customerKey, channel);
  if (!gate.ok) {
    await db
      .update(automationActions)
      .set({ status: "skipped", approvedBy: userId, payload: { ...payload, reason: gate.reason } })
      .where(eq(automationActions.id, actionId));
    await unblockEnrollment(action);
    return {
      ok: false,
      error: gate.reason === "unsubscribed" ? "Customer is unsubscribed — skipped." : "Customer is do-not-contact — skipped.",
      outcome: "skipped",
    };
  }

  // §frequency cap — approvals dispatch outside the tick, so the engine's
  // per-tick checker never sees them. Same policy, same order (after consent):
  // over the cap → skip, the flow continues past this step.
  const prefs = await getProjectPreferences();
  if (prefs.frequencyCap.enabled && !automation?.capExempt) {
    const since = new Date(Date.now() - prefs.frequencyCap.periodDays * 86_400_000);
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(automationActions)
      .where(
        and(
          eq(automationActions.customerKey, action.customerKey),
          eq(automationActions.kind, "send"),
          eq(automationActions.status, "sent"),
          gte(automationActions.sentAt, since),
        ),
      );
    if ((row?.n ?? 0) >= prefs.frequencyCap.maxSends) {
      await db
        .update(automationActions)
        .set({ status: "skipped", approvedBy: userId, payload: { ...payload, reason: "frequency_capped" } })
        .where(eq(automationActions.id, actionId));
      await unblockEnrollment(action);
      return {
        ok: false,
        error: `Customer already got ${prefs.frequencyCap.maxSends} automated messages in ${prefs.frequencyCap.periodDays} days — skipped.`,
        outcome: "skipped",
      };
    }
  }

  const to = await resolveRecipient(action.customerKey, channel);
  if (!to && channel !== "telegram") {
    await db
      .update(automationActions)
      .set({ status: "skipped", approvedBy: userId, payload: { ...payload, reason: "no_recipient" } })
      .where(eq(automationActions.id, actionId));
    await unblockEnrollment(action);
    return { ok: false, error: "No recipient on file — skipped.", outcome: "skipped" };
  }

  const subject = payload.subject ?? "A note from Roveki CRM";
  const body = payload.body ?? "";
  // Same outbound treatment as the engine's auto-send (shared helper — audit G9):
  // tracking pixel + click redirects + one-click List-Unsubscribe header, keyed
  // by the action row (token kind "a"). The messages row keeps the RAW body.
  let res;
  if (channel === "email") {
    const decorated = decorateAutomationEmail(await publicBaseUrl(), actionId, body, looksLikeHtml(body));
    res = await sendEmail(to ?? "", subject, decorated.body, decorated.headers ? { headers: decorated.headers } : undefined);
  } else {
    res = await sendToCustomer(channel, to ?? "", body);
  }

  const [msg] = await db
    .insert(messages)
    .values({
      customerKey: action.customerKey,
      channel,
      direction: "out",
      toAddr: to ?? "broadcast",
      subject: channel === "email" ? subject : null,
      body,
      userId,
      status: res.ok ? "sent" : "failed",
      externalId: res.id ?? null,
      error: res.ok ? null : (res.error ?? null),
    })
    .returning({ id: messages.id });

  await db
    .update(automationActions)
    .set({ status: res.ok ? "sent" : "failed", approvedBy: userId, messageId: msg?.id ?? null, sentAt: new Date(), error: res.ok ? null : (res.error ?? null) })
    .where(eq(automationActions.id, actionId));
  await unblockEnrollment(action);

  return res.ok ? { ok: true } : { ok: false, error: res.error ?? "Send failed." };
}

/** Edit a pending send's body/subject before approval. */
export async function editAction(actionId: number, patch: { subject?: string; body?: string }): Promise<ApproveResult> {
  const action = await getAction(actionId);
  if (!action) return { ok: false, error: "Action not found." };
  if (action.status !== "pending_approval") return { ok: false, error: "This action was already handled." };
  const db = await getDb();
  const payload = action.payload as ActionPayload;
  // Atomic claim (mirrors approveAction) so an edit can't mutate a row a
  // concurrent approval has already claimed/sent.
  const claimed = await db
    .update(automationActions)
    .set({ payload: { ...payload, subject: patch.subject ?? payload.subject, body: patch.body ?? payload.body } })
    .where(and(eq(automationActions.id, actionId), eq(automationActions.status, "pending_approval")))
    .returning({ id: automationActions.id });
  if (!claimed.length) return { ok: false, error: "This action was already handled." };
  return { ok: true };
}

/** Skip a pending send (don't send) and resume the flow. */
export async function skipAction(actionId: number, userId: number): Promise<ApproveResult> {
  const action = await getAction(actionId);
  if (!action) return { ok: false, error: "Action not found." };
  if (action.status !== "pending_approval") return { ok: false, error: "This action was already handled." };
  const db = await getDb();
  // Atomic claim: only skip a row still pending, so a concurrent approval that
  // already delivered isn't clobbered back to 'skipped'.
  const claimed = await db
    .update(automationActions)
    .set({ status: "skipped", approvedBy: userId })
    .where(and(eq(automationActions.id, actionId), eq(automationActions.status, "pending_approval")))
    .returning({ id: automationActions.id });
  if (!claimed.length) return { ok: false, error: "This action was already handled." };
  await unblockEnrollment(action);
  return { ok: true };
}
