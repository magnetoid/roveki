/** Read-only analytics over the automation tables for the /automation page.
 * Aggregates the automation_actions log + enrollments — no new tables, no
 * caches; every number is derived from the source rows at request time. */
import { getClient } from "@/db";
import { pendingApprovalCount, getAutomation } from "@/lib/automation/store";
import { compileCanvas } from "@/lib/automation/graph";

export interface AutomationOverview {
  /** Enabled automations. */
  activeCount: number;
  totalAutomations: number;
  /** All enrollments ever (source of truth, not the cached counters). */
  totalEnrolled: number;
  /** Sends drafted and waiting in the approval queue. */
  pendingApprovals: number;
  /** Send actions that went out in the last 7 days. */
  sends7d: number;
  /** Completed enrollments / all enrollments, 0-1; null when nothing enrolled. */
  completionRate: number | null;
  /** Lifetime sent/failed send-actions per automation id. */
  perAutomation: Record<number, { sent: number; failed: number }>;
  /** Daily sent/failed over the last 30 days ('YYYY-MM-DD'); days with no
   * activity are simply absent. */
  sendsByDay: { date: string; sent: number; failed: number }[];
}

export interface StepStat {
  stepIndex: number;
  /** Canvas node id this step compiled from (null for linear-only automations). */
  nodeId: string | null;
  /** Every action row this step has ever produced, whatever became of it —
   * the denominator the per-node counters read as "drafted". */
  drafted: number;
  sent: number;
  failed: number;
  skipped: number;
  pendingApproval: number;
  /** Drafts a PERSON approved. `claimed_at` is stamped only by approveAction,
   * so engine auto-sends (which leave it null) are cleanly excluded. */
  approved: number;
  /** Drafts a person skipped by hand. Engine suppressions also land on
   * 'skipped' with approved_by set (the approval path re-checks consent), but
   * they carry payload.reason — so a rejection is a skip with no reason. */
  rejected: number;
  /** Median seconds a draft waited for a person, or null when none has been
   * claimed. Auto-sent rows have no claim and are excluded, not counted as 0. */
  medianApprovalSeconds: number | null;
  /** Enrollments currently parked on this step (waiting or blocked). */
  waitingHere: number;
  /** Split steps only: how many rolled each branch. */
  branchA: number;
  branchB: number;
  /** Email send steps only: unique recipients who opened / clicked (from
   * email_events via action_id). 0 when the send predates tracking. */
  opened: number;
  clicked: number;
}

export interface AutomationStepStats {
  steps: StepStat[];
  totals: {
    enrolled: number;
    active: number;
    completed: number;
    exited: number;
    goalMet: number;
    /** goal_met exits / all enrollments; null when nothing enrolled. */
    conversionRate: number | null;
  };
}

/** Per-step counters for one automation — action outcomes by step_index, plus
 * where active enrollments are parked. nodeId comes from deterministically
 * re-compiling the stored canvas (same DFS → same order as the executable
 * steps), so the canvas can badge its nodes. */
export async function getStepStats(automationId: number): Promise<AutomationStepStats> {
  const client = getClient();
  const [automation, actions, parked, engagement, totals] = await Promise.all([
    getAutomation(automationId),
    client.query<{
      stepIndex: number;
      drafted: number;
      sent: number;
      failed: number;
      skipped: number;
      pendingApproval: number;
      approved: number;
      rejected: number;
      medianApprovalSeconds: number | null;
      branchA: number;
      branchB: number;
    }>(
      `select step_index as "stepIndex",
              count(*) filter (where kind <> 'split')::int as drafted,
              count(*) filter (where status = 'sent' and kind <> 'split')::int as sent,
              count(*) filter (where status = 'failed')::int as failed,
              count(*) filter (where status = 'skipped')::int as skipped,
              count(*) filter (where status = 'pending_approval')::int as "pendingApproval",
              count(*) filter (where claimed_at is not null)::int as approved,
              count(*) filter (where status = 'skipped' and approved_by is not null
                                 and payload->>'reason' is null)::int as rejected,
              (percentile_cont(0.5) within group (order by extract(epoch from (claimed_at - created_at)))
                 filter (where claimed_at is not null and created_at is not null))::float8
                as "medianApprovalSeconds",
              count(*) filter (where kind = 'split' and payload->>'branch' = 'a')::int as "branchA",
              count(*) filter (where kind = 'split' and payload->>'branch' = 'b')::int as "branchB"
         from automation_actions
        where automation_id = $1
        group by step_index`,
      [automationId],
    ),
    client.query<{ stepIndex: number; n: number }>(
      `select current_step_index as "stepIndex", count(*)::int as n
         from automation_enrollments
        where automation_id = $1 and status in ('enrolled','waiting')
        group by current_step_index`,
      [automationId],
    ),
    client.query<{ stepIndex: number; opened: number; clicked: number }>(
      `select a.step_index as "stepIndex",
              count(distinct e.customer_key) filter (where e.type = 'open')::int as opened,
              count(distinct e.customer_key) filter (where e.type = 'click')::int as clicked
         from email_events e
         join automation_actions a on a.id = e.action_id
        where a.automation_id = $1
        group by a.step_index`,
      [automationId],
    ),
    client.query<{ enrolled: number; active: number; completed: number; exited: number; goalMet: number }>(
      `select count(*)::int as enrolled,
              count(*) filter (where status in ('enrolled','waiting'))::int as active,
              count(*) filter (where status = 'completed')::int as completed,
              count(*) filter (where status = 'exited')::int as exited,
              count(*) filter (where status = 'exited' and exit_reason = 'goal_met')::int as "goalMet"
         from automation_enrollments
        where automation_id = $1`,
      [automationId],
    ),
  ]);

  const order = automation?.canvas ? compileCanvas(automation.canvas).order : [];
  const stepCount = (automation?.steps ?? []).length;
  const byIndex = new Map(actions.rows.map((r) => [r.stepIndex, r]));
  const parkedBy = new Map(parked.rows.map((r) => [r.stepIndex, r.n]));
  const engageBy = new Map(engagement.rows.map((r) => [r.stepIndex, r]));

  const steps: StepStat[] = Array.from({ length: stepCount }, (_, i) => {
    const a = byIndex.get(i);
    const en = engageBy.get(i);
    return {
      stepIndex: i,
      nodeId: order[i] ?? null,
      drafted: a?.drafted ?? 0,
      sent: a?.sent ?? 0,
      failed: a?.failed ?? 0,
      skipped: a?.skipped ?? 0,
      pendingApproval: a?.pendingApproval ?? 0,
      approved: a?.approved ?? 0,
      rejected: a?.rejected ?? 0,
      // A numeric coming back as a string (pg's default for numeric) would
      // silently become NaN downstream — coerce once, here.
      medianApprovalSeconds: a?.medianApprovalSeconds == null ? null : Number(a.medianApprovalSeconds),
      waitingHere: parkedBy.get(i) ?? 0,
      branchA: a?.branchA ?? 0,
      branchB: a?.branchB ?? 0,
      opened: en?.opened ?? 0,
      clicked: en?.clicked ?? 0,
    };
  });

  const t = totals.rows[0] ?? { enrolled: 0, active: 0, completed: 0, exited: 0, goalMet: 0 };
  return {
    steps,
    totals: {
      enrolled: t.enrolled,
      active: t.active,
      completed: t.completed,
      exited: t.exited,
      goalMet: t.goalMet,
      conversionRate: t.enrolled > 0 ? t.goalMet / t.enrolled : null,
    },
  };
}

export async function getAutomationOverview(): Promise<AutomationOverview> {
  const client = getClient();

  const pHeadline = client.query<{
    activeCount: number;
    totalAutomations: number;
    totalEnrolled: number;
    completedEnrollments: number;
    sends7d: number;
  }>(
    `select (select count(*)::int from automations where enabled) as "activeCount",
            (select count(*)::int from automations) as "totalAutomations",
            (select count(*)::int from automation_enrollments) as "totalEnrolled",
            (select count(*)::int from automation_enrollments where status = 'completed') as "completedEnrollments",
            (select count(*)::int from automation_actions
              where kind = 'send' and status = 'sent'
                and sent_at >= now() - interval '7 days') as "sends7d"`,
  );

  const pPerAutomation = client.query<{ automationId: number; sent: number; failed: number }>(
    `select automation_id as "automationId",
            count(*) filter (where status = 'sent')::int as sent,
            count(*) filter (where status = 'failed')::int as failed
       from automation_actions
      where kind = 'send' and status in ('sent','failed')
      group by automation_id`,
  );

  // Failed sends can miss sent_at (the engine logs the failure without a send
  // moment) — fall back to created_at so they still land on a day.
  const pByDay = client.query<{ date: string; sent: number; failed: number }>(
    `select to_char((coalesce(sent_at, created_at) AT TIME ZONE 'Europe/London')::date, 'YYYY-MM-DD') as "date",
            count(*) filter (where status = 'sent')::int as sent,
            count(*) filter (where status = 'failed')::int as failed
       from automation_actions
      where kind = 'send' and status in ('sent','failed')
        and coalesce(sent_at, created_at) >= now() - interval '30 days'
      group by 1
      order by 1`,
  );

  const [headline, perRows, byDay, pendingApprovals] = await Promise.all([
    pHeadline,
    pPerAutomation,
    pByDay,
    pendingApprovalCount(),
  ]);

  const h = headline.rows[0];
  const totalEnrolled = h?.totalEnrolled ?? 0;
  const perAutomation: Record<number, { sent: number; failed: number }> = {};
  for (const r of perRows.rows) perAutomation[r.automationId] = { sent: r.sent, failed: r.failed };

  return {
    activeCount: h?.activeCount ?? 0,
    totalAutomations: h?.totalAutomations ?? 0,
    totalEnrolled,
    pendingApprovals,
    sends7d: h?.sends7d ?? 0,
    completionRate: totalEnrolled > 0 ? (h?.completedEnrollments ?? 0) / totalEnrolled : null,
    perAutomation,
    sendsByDay: byDay.rows,
  };
}
