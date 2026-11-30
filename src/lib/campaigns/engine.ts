/**
 * Campaign send engine — drains materialized campaign_sends rows on the cron
 * tick (and via waitUntil right after "Send now").
 *
 * Safety model (mirrors the automation engine):
 *  - unique (campaignId, customerKey) on campaign_sends → a recipient exists once;
 *  - batches claimed with a single UPDATE … (SELECT … FOR UPDATE SKIP LOCKED)
 *    → overlapping ticks process disjoint rows;
 *  - consent (canContact) is checked per recipient at SEND time;
 *  - rows stuck `sending` >30 min (a died function) become failed/"interrupted"
 *    and are never auto-resent — for a broadcast, a duplicate is worse than a miss;
 *  - provider-level retry duplicates are covered inside the senders (Resend
 *    Idempotency-Key; Twilio retries:0).
 *
 * The per-row control flow is written against injectable deps so it unit-tests
 * without a DB (see engine.test.ts).
 */
import { getClient, getDb } from "@/db";
import { messages, type Campaign } from "@/db/schema";
import { sendEmail, sendToCustomer } from "@/lib/messaging";
import { canContact } from "@/lib/messaging/consent";
import { decorateEmailHtml, decorateEmailText, signToken, unsubHeaders } from "@/lib/messaging/email-tracking";
import { looksLikeHtml } from "@/lib/html";
import { publicBaseUrl } from "@/lib/settings";
import { renderTemplate } from "@/lib/messaging/templates";
import { resolveRecipient, buildTemplateVars } from "@/lib/automation/engine";
import { createBookRenderer } from "@/lib/dynamic-newsletters/context";
import { refreshCampaignCounters, getCampaign } from "@/lib/campaigns/store";
import { OPEN_SEND_STATUSES, type CampaignAbTest, type CampaignChannel, type CampaignSkipReason } from "@/lib/campaigns/types";

/** SQL fragment: send statuses that block finalization ('pending','sending','held'). */
const OPEN_STATUSES_SQL = OPEN_SEND_STATUSES.map((s) => `'${s}'`).join(",");

const STALE_MINUTES = 30;
const PAUSE_MS = 600; // between provider calls — Resend 2 req/s, Twilio ~1 MPS
export const BATCH_SIZE: Record<CampaignChannel, number> = { email: 100, sms: 50, whatsapp: 50 };

export interface ClaimedSend {
  id: number;
  customerKey: string;
  /** A/B subject variant assigned at materialization (or the winner, post-decision). */
  variant?: "a" | "b" | null;
}

export interface SendPatch {
  /** `pending` is the deadline revert: a claimed row we ran out of budget for
   * (no provider call made yet) goes back to the queue for the next tick. */
  status: "sent" | "failed" | "skipped" | "pending";
  toAddr?: string | null;
  messageId?: number;
  skipReason?: CampaignSkipReason;
  error?: string;
  sentAt?: Date;
}

/** Per-row send context — the send id keys the engagement-tracking tokens
 * (open pixel / click redirect / unsubscribe) decorated into email bodies. */
export interface SendContext {
  customerKey: string;
  sendId: number;
}

export interface CampaignEngineDeps {
  now(): Date;
  canContact(customerKey: string, channel: CampaignChannel): Promise<{ ok: boolean; reason?: string }>;
  resolveRecipient(customerKey: string, channel: CampaignChannel): Promise<string | null>;
  renderContent(customerKey: string, variant?: "a" | "b" | null): Promise<{ subject: string; body: string }>;
  send(to: string, subject: string, body: string, ctx: SendContext): Promise<{ ok: boolean; messageId?: number; error?: string }>;
  updateSend(id: number, patch: SendPatch): Promise<void>;
  sleep(ms: number): Promise<void>;
  /** Cheap gate re-checked before every send so a mid-batch cancel stops the
   * rest of an already-claimed batch (bounds over-send to ≤1 in-flight row). */
  shouldContinue?(): Promise<boolean>;
  /** Epoch-ms cutoff checked before EVERY row, not just between batches. A full
   * email batch is 100 × (send + 600ms pause) ≈ 1-2 min of uninterruptible work,
   * so starting one near the function budget used to overrun maxDuration and be
   * killed mid-batch — stranding ~100 claimed rows for the 30-min stale sweep.
   * Past the deadline the unprocessed remainder reverts to `pending` instead. */
  deadlineAt?: number;
}

export interface BatchCounts {
  sent: number;
  failed: number;
  skipped: number;
}

/** Terminal campaign status from the send tallies. Consent/recipient skips alone
 * never demote a campaign — a fully-skipped broadcast still completed cleanly. */
export function decideFinalStatus(counts: { sent: number; failed: number }): "sent" | "partial" | "failed" {
  if (counts.failed === 0) return "sent";
  return counts.sent > 0 ? "partial" : "failed";
}

/** Drive one claimed batch through consent → recipient → render → send. Pure
 * against deps; DB writes happen through deps.updateSend. */
export async function processClaimed(
  channel: CampaignChannel,
  rows: ClaimedSend[],
  deps: CampaignEngineDeps,
): Promise<BatchCounts> {
  const counts: BatchCounts = { sent: 0, failed: 0, skipped: 0 };
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    // Out of time budget → hand the unprocessed remainder back to the queue
    // (status pending; no provider call was made for these rows) and stop,
    // instead of running past the platform kill and stranding them as
    // 'sending' until the stale sweep fails them 30 minutes later.
    if (deps.deadlineAt && Date.now() > deps.deadlineAt) {
      for (const rest of rows.slice(i)) {
        try {
          await deps.updateSend(rest.id, { status: "pending" });
        } catch {
          // Revert write failed — the stale sweep settles this row later.
        }
      }
      break;
    }
    // A cancel between claim and here flips remaining rows to skipped/canceled;
    // stop rather than send them (they keep the status cancel already set).
    if (deps.shouldContinue && !(await deps.shouldContinue())) break;
    // Per-row isolation (mirrors the automation engine): a transient throw on
    // one recipient (render/consent/provider/DB blip) must fail just that row,
    // not abandon every other claimed recipient to the stale-recovery sweep.
    try {
      const gate = await deps.canContact(row.customerKey, channel);
      if (!gate.ok) {
        await deps.updateSend(row.id, {
          status: "skipped",
          skipReason: (gate.reason as CampaignSkipReason | undefined) ?? "do_not_contact",
        });
        counts.skipped++;
        continue;
      }
      const to = await deps.resolveRecipient(row.customerKey, channel);
      if (!to) {
        await deps.updateSend(row.id, { status: "skipped", skipReason: "no_recipient" });
        counts.skipped++;
        continue;
      }
      const { subject, body } = await deps.renderContent(row.customerKey, row.variant);
      const res = await deps.send(to, subject, body, { customerKey: row.customerKey, sendId: row.id });
      await deps.updateSend(row.id, {
        status: res.ok ? "sent" : "failed",
        toAddr: to,
        messageId: res.messageId,
        error: res.ok ? undefined : (res.error ?? "send failed"),
        sentAt: deps.now(),
      });
      if (res.ok) counts.sent++;
      else counts.failed++;
      // Pace only actual provider calls; skips are free.
      await deps.sleep(PAUSE_MS);
    } catch (err) {
      // Record the failure on this row and carry on with the rest of the batch.
      counts.failed++;
      try {
        await deps.updateSend(row.id, {
          status: "failed",
          error: err instanceof Error ? err.message.slice(0, 500) : "send error",
        });
      } catch {
        // If even the failure write fails, the stale-recovery sweep will settle
        // this single row later; don't let it take down the batch.
      }
    }
  }
  return counts;
}

/* ------------------------------------------------------------------ */
/* DB-backed effects                                                   */
/* ------------------------------------------------------------------ */

/** Atomically claim up to `limit` pending rows — the SKIP LOCKED subselect keeps
 * concurrent ticks on disjoint sets even before the UPDATE lands. */
async function claimBatch(campaignId: number, limit: number): Promise<ClaimedSend[]> {
  const { rows } = await getClient().query<ClaimedSend>(
    `UPDATE campaign_sends SET status = 'sending', updated_at = now()
      WHERE id IN (
        SELECT id FROM campaign_sends
         WHERE campaign_id = $1 AND status = 'pending'
         ORDER BY id LIMIT $2
         FOR UPDATE SKIP LOCKED
      )
      RETURNING id, customer_key AS "customerKey", variant`,
    [campaignId, limit],
  );
  return rows;
}

/** Rows stuck mid-send (function died) fail closed — never auto-resent. */
async function recoverStale(): Promise<number> {
  const { rows } = await getClient().query(
    `UPDATE campaign_sends SET status = 'failed', error = 'interrupted', updated_at = now()
      WHERE status = 'sending' AND updated_at < now() - interval '${STALE_MINUTES} minutes'
      RETURNING id`,
  );
  return rows.length;
}

/** When no work remains, settle the campaign's terminal status + counters.
 * `held` rows (A/B remainder awaiting the winner) count as open work — an A/B
 * campaign whose sample has drained must stay `sending` until the decision. */
export async function finalizeIfDone(campaignId: number): Promise<boolean> {
  const client = getClient();
  const { rows } = await client.query<{ pending: number; sent: number; failed: number }>(
    `SELECT count(*) FILTER (WHERE status IN (${OPEN_STATUSES_SQL}))::int AS pending,
            count(*) FILTER (WHERE status = 'sent')::int AS sent,
            count(*) FILTER (WHERE status = 'failed')::int AS failed
       FROM campaign_sends WHERE campaign_id = $1`,
    [campaignId],
  );
  const t = rows[0] ?? { pending: 0, sent: 0, failed: 0 };
  if (t.pending > 0) return false;
  const final = decideFinalStatus(t);
  // Conditional on status='sending' so a concurrent cancel wins.
  await client.query(
    `UPDATE campaigns SET status = $2, completed_at = now(), updated_at = now()
      WHERE id = $1 AND status = 'sending'`,
    [campaignId, final],
  );
  await refreshCampaignCounters(campaignId);
  return true;
}

/**
 * One recipient's subject and body. `bookVarsFor` supplies the Dynamic
 * newsletters `book_N_*` values (createBookRenderer — {} when the body has no
 * books block), so each reader gets books they don't own.
 */
export async function renderCampaignContent(
  campaign: Campaign,
  key: string,
  variant: "a" | "b" | null | undefined,
  bookVarsFor: (key: string | null) => Promise<Record<string, string>>,
): Promise<{ subject: string; body: string }> {
  const vars = { ...(await buildTemplateVars(key)), ...(await bookVarsFor(key)) };
  // Variant B gets the A/B test subject; A (and everything post-decision
  // when A won) uses the campaign subject. Bodies are shared.
  const ab = campaign.abTest;
  const subjectSource = ab?.enabled && variant === "b" ? ab.subjectB : campaign.subject || campaign.name;
  return {
    subject: renderTemplate(subjectSource, vars),
    body: renderTemplate(campaign.body, vars),
  };
}

function defaultDeps(campaign: Campaign, deadlineAt?: number): CampaignEngineDeps {
  // Picks and best-sellers load once per batch, on the first recipient.
  const bookVarsFor = createBookRenderer(campaign);
  return {
    deadlineAt,
    now: () => new Date(),
    canContact: (key, channel) => canContact(key, channel),
    resolveRecipient: (key, channel) => resolveRecipient(key, channel),
    async shouldContinue() {
      const { rows } = await getClient().query<{ status: string }>("SELECT status FROM campaigns WHERE id = $1", [campaign.id]);
      return rows[0]?.status === "sending";
    },
    renderContent: (key, variant) => renderCampaignContent(campaign, key, variant, bookVarsFor),
    async send(to, subject, body, ctx) {
      let res;
      if (campaign.channel === "email") {
        // Engagement tracking + one-click unsubscribe, keyed by the send row.
        // Skipped when no public base URL is configured (bare local dev) —
        // tracking URLs that can't resolve would just break images/links.
        const base = await publicBaseUrl();
        let outBody = body;
        let opts: { headers?: Record<string, string> } | undefined;
        if (base) {
          outBody = looksLikeHtml(body)
            ? decorateEmailHtml(body, { sendId: ctx.sendId, base })
            : decorateEmailText(body, { sendId: ctx.sendId, base });
          opts = { headers: unsubHeaders(base, signToken("u", ctx.sendId)) };
        }
        res = await sendEmail(to, subject, outBody, opts);
      } else {
        res = await sendToCustomer(campaign.channel, to, body);
      }
      const db = await getDb();
      const [row] = await db
        .insert(messages)
        .values({
          customerKey: ctx.customerKey,
          channel: campaign.channel,
          direction: "out",
          toAddr: to,
          subject: campaign.channel === "email" ? subject : null,
          // The UNDECORATED body — per-send tracking URLs are noise in the inbox timeline.
          body,
          userId: campaign.createdBy,
          status: res.ok ? "sent" : "failed",
          externalId: res.id ?? null,
          error: res.ok ? null : (res.error ?? null),
        })
        .returning({ id: messages.id });
      return { ok: res.ok, messageId: row?.id, error: res.error };
    },
    async updateSend(id, patch) {
      await getClient().query(
        `UPDATE campaign_sends SET
           status = $2,
           to_addr = COALESCE($3, to_addr),
           message_id = COALESCE($4, message_id),
           skip_reason = $5,
           error = $6,
           sent_at = $7,
           updated_at = now()
         WHERE id = $1
           -- A deadline revert to 'pending' must only touch rows still 'sending':
           -- if a cancel already flipped this row to skipped/canceled, leave it
           -- (else it'd be resurrected into pending limbo on a canceled campaign).
           AND ($2 <> 'pending' OR status = 'sending')`,
        [id, patch.status, patch.toAddr ?? null, patch.messageId ?? null, patch.skipReason ?? null, patch.error ?? null, patch.sentAt ?? null],
      );
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
}

export interface BatchResult extends BatchCounts {
  claimed: number;
  remaining: number;
  completed: boolean;
}

/** Claim + process one batch for a `sending` campaign; finalize when drained. */
export async function processCampaignBatch(campaignId: number, batchSize?: number, deadlineAt?: number): Promise<BatchResult> {
  // Load via the Drizzle store so camelCase columns (createdBy) are populated —
  // a raw SELECT * returns snake_case and would attribute every logged message
  // to userId=NULL.
  const campaign = await getCampaign(campaignId);
  if (!campaign || campaign.status !== "sending") {
    return { claimed: 0, sent: 0, failed: 0, skipped: 0, remaining: 0, completed: false };
  }

  const limit = batchSize ?? BATCH_SIZE[campaign.channel] ?? 50;
  const claimed = await claimBatch(campaignId, limit);
  const counts = claimed.length
    ? await processClaimed(campaign.channel, claimed, defaultDeps(campaign, deadlineAt))
    : { sent: 0, failed: 0, skipped: 0 };
  await refreshCampaignCounters(campaignId);

  const { rows: remainRows } = await getClient().query<{ n: number }>(
    `SELECT count(*)::int AS n FROM campaign_sends WHERE campaign_id = $1 AND status = 'pending'`,
    [campaignId],
  );
  const remaining = remainRows[0]?.n ?? 0;
  const completed = remaining === 0 ? await finalizeIfDone(campaignId) : false;
  return { claimed: claimed.length, ...counts, remaining, completed };
}

/** Keep draining one campaign until done or the time budget runs out — used by
 * waitUntil() after "Send now" so progress starts immediately. */
export async function processUntilDone(campaignId: number, budgetMs = 250_000): Promise<void> {
  const deadline = Date.now() + budgetMs;
  for (;;) {
    const r = await processCampaignBatch(campaignId, undefined, deadline);
    if (r.completed || (r.claimed === 0 && r.remaining === 0)) return;
    if (r.claimed === 0 || Date.now() > deadline) return; // another worker owns it / out of budget
  }
}

/** Decide due A/B subject tests: once the test window has elapsed AND the
 * sample has fully drained, count the winner metric per variant, stamp the
 * decision (guarded so a concurrent cancel wins) and release the held
 * remainder as pending rows carrying the winning variant — the same tick's
 * drain then sends them with the winning subject. Ties and zero-zero go to A,
 * deterministically. Returns how many campaigns were decided. */
export async function decideAbWinners(): Promise<number> {
  const client = getClient();
  const { rows: due } = await client.query<{ id: number; abTest: CampaignAbTest }>(
    `SELECT id, ab_test AS "abTest" FROM campaigns
      WHERE status = 'sending' AND channel = 'email'
        AND ab_test IS NOT NULL AND ab_test->>'phase' = 'testing'
        AND started_at + make_interval(hours => (ab_test->>'decideAfterHours')::numeric::int) <= now()
        AND NOT EXISTS (
          SELECT 1 FROM campaign_sends s
           WHERE s.campaign_id = campaigns.id
             AND s.variant IS NOT NULL AND s.status IN ('pending','sending')
        )`,
  );

  let decided = 0;
  for (const c of due) {
    const metricCol = c.abTest.winnerMetric === "clicks" ? "clicked_at" : "opened_at";
    const { rows: perf } = await client.query<{ variant: "a" | "b"; sent: number; hits: number }>(
      `SELECT variant,
              count(*) FILTER (WHERE status = 'sent')::int AS sent,
              count(*) FILTER (WHERE ${metricCol} IS NOT NULL)::int AS hits
         FROM campaign_sends WHERE campaign_id = $1 AND variant IS NOT NULL GROUP BY variant`,
      [c.id],
    );
    const stat: Record<"a" | "b", { sent: number; hits: number }> = { a: { sent: 0, hits: 0 }, b: { sent: 0, hits: 0 } };
    for (const p of perf) stat[p.variant] = { sent: p.sent, hits: p.hits };
    // Compare RATE (hits / sent), not raw hit counts — the A/B cohorts can differ
    // in size (odd sample → A gets one extra), so counts bias toward the larger
    // cohort. Ties and 0-send cohorts go to A, deterministically.
    const rate = (v: "a" | "b") => (stat[v].sent > 0 ? stat[v].hits / stat[v].sent : 0);
    const winner: "a" | "b" = rate("b") > rate("a") ? "b" : "a";

    // ORDER IS LOAD-BEARING: release the held remainder FIRST, commit the phase
    // watermark SECOND. These are two statements on the neon-http driver — each its
    // own connection, so there is no transaction around them. Watermark-first meant a
    // crash in between left phase='decided' with rows still 'held': the due query
    // above requires phase='testing' so it never returned again, recoverStale only
    // touches 'sending' sends, and finalizeIfDone counts 'held' as open work — so the
    // campaign wedged in 'sending' forever and up to ~95% of the audience never sent.
    // Release-first makes that window benign: the rows are already 'pending' so the
    // drainer sends them, and a later tick simply decides the campaign again (the
    // release then matches 0 rows — an idempotent no-op).
    //
    // Unguarded release is safe against a concurrent cancel either way: if cancel ran
    // first the rows are no longer 'held' (no-op); if it runs after, it catches them
    // as 'pending' (cancelCampaign covers pending/sending/held alike).
    await client.query(
      `UPDATE campaign_sends SET status = 'pending', variant = $2, updated_at = now()
        WHERE campaign_id = $1 AND status = 'held'`,
      [c.id, winner],
    );

    const decidedAb: CampaignAbTest = { ...c.abTest, phase: "decided", winner, decidedAt: new Date().toISOString() };
    const { rows: guard } = await client.query(
      `UPDATE campaigns SET ab_test = $2::jsonb, updated_at = now()
        WHERE id = $1 AND status = 'sending' AND ab_test->>'phase' = 'testing'
        RETURNING id`,
      [c.id, JSON.stringify(decidedAb)],
    );
    if (!guard.length) continue; // canceled/finalized concurrently — leave it be
    console.warn(
      `[campaigns] A/B decided for campaign ${c.id}: winner ${winner} ` +
        `(a=${stat.a.hits}/${stat.a.sent}, b=${stat.b.hits}/${stat.b.sent} ${c.abTest.winnerMetric})`,
    );
    decided++;
  }
  return decided;
}

export interface CampaignRunResult {
  recovered: number;
  started: number;
  decided: number;
  sent: number;
  failed: number;
  skipped: number;
  completed: number;
}

/** Cron entry point: recover stale rows, flip due campaigns live, decide due
 * A/B tests, drain batches. */
export async function runDueCampaigns(opts: { budgetMs?: number } = {}): Promise<CampaignRunResult> {
  const client = getClient();
  const recovered = await recoverStale();

  const { rows: started } = await client.query<{ id: number }>(
    `UPDATE campaigns SET status = 'sending', started_at = COALESCE(started_at, now()), updated_at = now()
      WHERE status = 'scheduled' AND scheduled_at <= now()
      RETURNING id`,
  );

  // Isolated for the same reason the per-campaign drain below is: an A/B decision
  // throwing (bad jsonb, transient DB error) must not abandon this tick's sending
  // for every OTHER campaign.
  let decided = 0;
  try {
    decided = await decideAbWinners();
  } catch (err) {
    console.error("[campaigns] A/B decision pass failed:", err);
  }

  const { rows: active } = await client.query<{ id: number }>(
    `SELECT id FROM campaigns WHERE status = 'sending' ORDER BY started_at NULLS FIRST`,
  );

  const result: CampaignRunResult = {
    recovered,
    started: started.length,
    decided,
    sent: 0,
    failed: 0,
    skipped: 0,
    completed: 0,
  };
  const deadline = Date.now() + (opts.budgetMs ?? 250_000);
  for (const { id } of active) {
    // Per-campaign isolation: a transient error draining one campaign must not
    // abandon the remaining 'sending' campaigns for this tick (mirrors the
    // automation engine's per-row try/catch).
    try {
      for (;;) {
        const r = await processCampaignBatch(id, undefined, deadline);
        result.sent += r.sent;
        result.failed += r.failed;
        result.skipped += r.skipped;
        if (r.completed) result.completed++;
        if (r.completed || r.claimed === 0) break;
        if (Date.now() > deadline) return result;
      }
    } catch (err) {
      console.error(`[campaigns] campaign ${id} drain failed (skipping this tick):`, err);
    }
  }
  return result;
}
