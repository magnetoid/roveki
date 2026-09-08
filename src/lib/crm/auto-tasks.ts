/**
 * The daily worklist (§24).
 *
 * WHAT THIS USED TO DO, AND WHY IT PRODUCED 6,206 TASKS AND ONE COMPLETION.
 *
 * It created up to 200 tasks a night and skipped any customer who already had an
 * open task — *any* open task, of any kind. So a task, once created, excluded
 * that customer forever; the job simply walked 200 further down the
 * total_spent list each night and nothing ever retired. The backlog grew
 * monotonically (≈31 days × 200), every task fell due at 23:59 the day it was
 * made and was overdue by morning, and the only surface that showed them sorted
 * by due date and took the first 30 — so the list a person actually saw was the
 * 30 OLDEST, which is the least useful slice of it. A list of 6,206 things is
 * not a worklist, it is a wall, and the completion count says so.
 *
 * It is now a RECONCILER, not a generator. Each run computes the N customers
 * most worth contacting today and makes the open generated tasks equal that set:
 * ones that are still in it are left alone (so a task keeps its identity and its
 * age), ones that have dropped out are cancelled, ones that are new are created.
 * Running it twice changes nothing the second time. The list has a fixed size,
 * so it can be finished — which is the only way "tasks completed per day" can
 * ever be a number above zero.
 *
 * Two further changes of substance:
 *  - It ranks by money at risk (predicted value × churn risk) rather than by
 *    lifetime spend, and stores that number on the task, so the order is
 *    defensible and checkable by hand.
 *  - It asks whether we are allowed to contact the person at all. The old job
 *    never did: it would happily raise "call this clinic" against someone who
 *    had asked us not to. Nothing had gone out — no open task currently sits on
 *    an opted-out contact — but nothing was stopping it either.
 */
import { sql } from "drizzle-orm";
import { getClient, getDb } from "@/db";
import { tasks } from "@/db/schema";
import { contactDisplayName } from "@/lib/format";
import { canContact } from "@/lib/messaging/consent";
import { LOCAL_TOMORROW_START } from "./time-sql";

/** How many generated tasks may be open at once. A day's work, not a backlog. */
export const WORKLIST_SIZE = 25;

/** Marks a task as made by this job. The only rows it may ever cancel. */
export const AUTO_SOURCE = "auto";

interface Row {
  customer_key: string;
  first_name: string | null;
  last_name: string | null;
  lifecycle_stage: string | null;
  frequency_band: string | null;
  reorder_status: string | null;
  recency_days: number | null;
  score: string | null;
  owner: number | null;
  has_task: boolean;
}

// No email column in this query — the shared helper falls straight through to the key.
const displayName = (r: Row): string =>
  contactDisplayName({ firstName: r.first_name, lastName: r.last_name }, r.customer_key);

export interface WorklistResult {
  /** New tasks raised this run. */
  created: number;
  /** Previously-open generated tasks that have dropped out of the list. */
  retired: number;
  /** Already open and still deserved — left untouched. */
  kept: number;
  /** Candidates considered before the cut. */
  scanned: number;
  /** Dropped because we may not contact them. */
  skippedNoConsent: number;
}

export async function runAutoTasks(opts: { limit?: number } = {}): Promise<WorklistResult> {
  const c = getClient();
  const db = await getDb();
  const limit = Math.max(1, Math.min(200, opts.limit ?? WORKLIST_SIZE));
  const empty: WorklistResult = { created: 0, retired: 0, kept: 0, scanned: 0, skippedNoConsent: 0 };

  const sys = (await c.query("select id from users where role = 'admin' order by id limit 1", [])).rows[0];
  const systemUser = sys?.id as number | undefined;
  if (!systemUser) return empty;

  // Rank by money at risk: what we predict the account is worth over the next
  // year, discounted by how likely we think it is to lapse. Both come from the
  // nightly model. Where the model has no opinion the historical spend stands in
  // for value and the risk defaults to neutral — stated here rather than hidden
  // in a coefficient, so any position in the list can be reproduced by hand.
  //
  // Consent is pre-filtered in SQL so the ranking is done over a legal
  // candidate set; canContact() below is still the authority, and re-checks the
  // ones that survive. Doing it only in SQL would duplicate a rule that lives
  // in one place on purpose.
  const { rows } = await c.query(
    `select cm.customer_key, cm.first_name, cm.last_name, cm.lifecycle_stage,
            cm.frequency_band, cm.reorder_status, cm.recency_days,
            round(coalesce(cm.predicted_clv, cm.total_spent, 0)
                  * coalesce(cm.churn_risk, 50) / 100.0, 2) as score,
            ou.id as owner,
            exists (select 1 from tasks t
                     where t.customer_key = cm.customer_key
                       and t.status = 'open' and t.source = $2) as has_task
       from customer_metrics cm
       left join customer_ownership co on co.customer_key = cm.customer_key
       -- Only assign to an ACTIVE owner (audit C4): a deactivated user can't see
       -- the app, so a task assigned to them is invisible forever. No active
       -- owner -> ou.id is null -> the insert falls back to systemUser below.
       left join users ou on ou.id = co.assigned_user_id and ou.active
      where ((cm.frequency_band ilike '%vip%'
              and (cm.lifecycle_stage = 'At-Risk' or coalesce(cm.recency_days, 0) >= 45))
             or cm.reorder_status = 'overdue')
        -- Never raise outreach against someone who has opted out.
        and not exists (select 1 from customer_tags ct
                         where ct.customer_key = cm.customer_key
                           and ct.tag in ('Do not contact', 'Unsubscribed: email'))
        -- A human's open task on this customer means it is already being handled;
        -- don't add a second one alongside it. Generated tasks do NOT suppress,
        -- because reconciling them is this function's whole job.
        and not exists (select 1 from tasks t
                         where t.customer_key = cm.customer_key
                           and t.status = 'open' and t.source <> $2)
      order by score desc nulls last, cm.customer_key
      limit $1`,
    [limit, AUTO_SOURCE],
  );

  const candidates = rows as unknown as Row[];
  const keep: string[] = [];
  /** Parallel arrays for the re-score below — kept rows only, so they align. */
  const keptKeys: string[] = [];
  const keptScores: string[] = [];
  let created = 0;
  let kept = 0;
  let skippedNoConsent = 0;

  for (const r of candidates) {
    // The SQL prefilter covers the tags; this is the real gate, and it also
    // consults the Omnisend mirror (refreshing it when stale). A task saying
    // "call them" is outreach, so it is checked against the call channel.
    const decision = await canContact(r.customer_key, "call").catch(() => ({ ok: true as const }));
    if (!decision.ok) {
      skippedNoConsent++;
      continue;
    }
    keep.push(r.customer_key);

    if (r.has_task) {
      kept++;
      keptKeys.push(r.customer_key);
      keptScores.push(r.score ?? "0");
      continue;
    }
    // Isolate each insert — one bad row (e.g. a transient DB error) must not abort
    // the whole run and starve the remaining (higher-priority) recipients.
    try {
      const vip = (r.frequency_band ?? "").toLowerCase().includes("vip");
      const atRisk = r.lifecycle_stage === "At-Risk";
      const title = vip
        ? `Re-engage VIP: ${displayName(r)}`
        : `Reorder overdue — follow up: ${displayName(r)}`;
      const body = vip
        ? atRisk
          ? "Auto-created: at-risk VIP — reach out to protect the account before they churn."
          : `Auto-created: VIP hasn't ordered in ${r.recency_days ?? "45+"} days — check in before they slip.`
        : "Auto-created: reorder is overdue — check in and prompt a reorder.";
      await db.insert(tasks).values({
        customerKey: r.customer_key,
        title,
        type: vip ? "reactivation" : "follow_up",
        priority: vip ? "high" : "normal",
        status: "open",
        source: AUTO_SOURCE,
        score: r.score,
        assignedUserId: r.owner ?? systemUser,
        createdBy: systemUser,
        body,
        // Due at the end of TODAY (local). Without a due date these tasks were
        // invisible: every surface that tells someone about a task filters NULL out
        // — the digest (`due_at IS NOT NULL`), both badge buckets (`due_at < now()`
        // / `due_at < tomorrow`) and the dashboard counts — and the dashboard list
        // sorts `due_at ASC NULLS LAST`, so they also sank below every dated task.
        // sql.raw: LOCAL_TOMORROW_START is a raw SQL string, not a SQL fragment —
        // interpolating it bare binds it as a TEXT parameter, so Postgres runs
        // `$n - interval '1 second'` on text and the whole insert fails (every
        // auto-task silently failed to create from 2026-07-17). Inline it as SQL.
        dueAt: sql`${sql.raw(LOCAL_TOMORROW_START)} - interval '1 second'`,
      });
      created++;
    } catch (err) {
      console.error(`[auto-tasks] failed to create task for ${r.customer_key}:`, err);
    }
  }

  // Re-score the ones we kept. A kept task is deliberately NOT recreated — it
  // holds its id and its age — but the model runs every night, so its score
  // would otherwise be frozen at whatever it was the day it was raised. Tasks
  // that predate the score column would keep a null one for ever, and since the
  // dashboard orders by `score DESC NULLS LAST`, a list of nulls is a list in no
  // order at all: correctly chosen, arbitrarily arranged.
  if (keptKeys.length) {
    await c.query(
      `update tasks t
          set score = v.score, updated_at = now()
         from (select unnest($1::text[]) as key, unnest($2::numeric[]) as score) v
        where t.customer_key = v.key and t.status = 'open' and t.source = $3
          and t.score is distinct from v.score`,
      [keptKeys, keptScores, AUTO_SOURCE],
    );
  }

  // Retire everything this job raised that is no longer in the list. Cancelled,
  // never deleted, and scoped by `source` — a task a person wrote is not ours to
  // touch, whatever its title or body looks like.
  //
  // On the first run after this change that is the whole accumulated backlog, in
  // one statement. `= ANY($1)` with an empty array is false for every row, which
  // is the correct behaviour when nothing qualifies today.
  // RETURNING rather than rowCount: the shared SqlClient interface only promises
  // `{ rows }`, so a rowCount read is undefined on this path and the reported
  // figure would have been a permanent zero — in production as well as in tests.
  const retiredRes = await c.query(
    `update tasks
        set status = 'cancelled', updated_at = now()
      where status = 'open' and source = $2 and not (customer_key = any($1::text[]))
      returning id`,
    [keep, AUTO_SOURCE],
  );
  const retired = retiredRes.rows.length;

  return { created, retired, kept, scanned: candidates.length, skippedNoConsent };
}
