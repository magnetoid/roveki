/**
 * Orchestration, called from the cron tick: enroll, claim due enrollments,
 * advance each one, recover anything stranded, and refresh the counters.
 */
import {
  and,
  eq,
  inArray,
  lte,
  or,
  isNull,
  sql,
} from "drizzle-orm";
import { getClient, getDb } from "@/db";
import { automations, automationEnrollments } from "@/db/schema";
import { matchingKeys } from "@/lib/segments/evaluate";
import { shapeSendTime, DEFAULT_TZ, type SendWindowConfig } from "@/lib/automation/send-window";
import { getProjectPreferences } from "@/lib/crm/project-preferences";
import { END_JUMP } from "@/lib/automation/types";
import type { AutomationStep, AutomationTrigger } from "@/lib/automation/types";

import { defaultDeps, systemUserId } from "./effects";
import { enrollNew } from "./enroll";
import { advanceEnrollment } from "./interpreter";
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
export const STALE_ACTION_MINUTES = 15;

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
export async function recoverStaleActions(): Promise<number> {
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
