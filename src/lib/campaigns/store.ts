/**
 * Campaigns store — CRUD + lifecycle for one-shot broadcasts (campaigns plugin).
 *
 * Lifecycle rules enforced here:
 *  - content/audience editable only while `draft`;
 *  - scheduleCampaign SNAPSHOTS the segment criteria and materializes the
 *    audience into campaign_sends (unique (campaignId, customerKey) = the
 *    idempotency keystone) — consent is deliberately NOT checked here, it is
 *    re-checked per recipient at send time by the engine;
 *  - cancel flips remaining pending rows to skipped/canceled;
 *  - delete allowed only for draft/canceled and cascades the send rows.
 */
import { desc, eq, and, inArray } from "drizzle-orm";
import { getClient, getDb } from "@/db";
import { campaigns, campaignSends, type Campaign, type CampaignSend } from "@/db/schema";
import { getSegment, manualMemberKeys } from "@/lib/segments/service";
import { matchingKeys, countMatching } from "@/lib/segments/evaluate";
import { isRecomputeRunning } from "@/lib/analytics/recompute";
import { DO_NOT_CONTACT_TAG, EMAIL_UNSUBSCRIBED_TAG } from "@/lib/messaging/consent";
import { fnv1a } from "@/lib/fnv";
import { sanitiseBookPicks, type BookPicks } from "@/lib/dynamic-newsletters/books";
import {
  CAMPAIGN_CHANNELS,
  OPEN_SEND_STATUSES,
  AB_SAMPLE_MIN,
  AB_SAMPLE_MAX,
  AB_DECIDE_HOURS_MIN,
  AB_DECIDE_HOURS_MAX,
  SMS_MAX_LEN,
  type CampaignAbTest,
  type CampaignAudienceKind,
  type CampaignChannel,
  type CampaignSendStatus,
  type CampaignSkipReason,
} from "@/lib/campaigns/types";

export interface CampaignInput {
  name: string;
  channel: CampaignChannel;
  segmentId: number | null;
  templateId?: number | null;
  subject?: string | null;
  body: string;
  /** GrapesJS/MJML project JSON for re-editing (email designer). */
  designDoc?: unknown | null;
  abTest?: CampaignAbTest | null;
  /** Dynamic newsletters: the books block's picks (sanitised on write). */
  bookPicks?: BookPicks | null;
  audienceKind?: CampaignAudienceKind;
  sourceCampaignId?: number | null;
}

/** A/B config sanity — null when fine, a user-facing error when not. */
export function validateAbTest(channel: CampaignChannel, ab: CampaignAbTest | null | undefined): string | null {
  if (!ab?.enabled) return null;
  if (channel !== "email") return "A/B testing is email-only";
  if (!ab.subjectB?.trim()) return "A/B test needs a variant B subject";
  if (!(ab.samplePct >= AB_SAMPLE_MIN && ab.samplePct <= AB_SAMPLE_MAX)) {
    return `A/B sample must be ${AB_SAMPLE_MIN}–${AB_SAMPLE_MAX}% of the audience`;
  }
  // Must be a whole number: decideAbWinners casts it to `int` in SQL
  // (make_interval), and a fractional value ('1.5'::int) throws and would halt
  // the whole campaign drain tick.
  if (
    !Number.isInteger(ab.decideAfterHours) ||
    !(ab.decideAfterHours >= AB_DECIDE_HOURS_MIN && ab.decideAfterHours <= AB_DECIDE_HOURS_MAX)
  ) {
    return `Decide the winner between ${AB_DECIDE_HOURS_MIN} and ${AB_DECIDE_HOURS_MAX} whole hours after the test starts`;
  }
  if (ab.winnerMetric !== "opens" && ab.winnerMetric !== "clicks") return "Pick a winner metric";
  return null;
}

/** Minimum to save a draft: a name and a valid channel. */
export function validateDraft(b: Partial<CampaignInput>): string | null {
  if (!b.name?.trim()) return "Name is required";
  if (!b.channel || !CAMPAIGN_CHANNELS.includes(b.channel)) return "Choose a channel";
  return null;
}

export { SMS_MAX_LEN } from "./types";

/** Everything a campaign needs before it may schedule/send. */
export function validateForSend(
  c: Pick<Campaign, "name" | "channel" | "segmentId" | "subject" | "body" | "abTest" | "audienceKind" | "sourceCampaignId">,
): string | null {
  const draftErr = validateDraft({ name: c.name, channel: c.channel });
  if (draftErr) return draftErr;
  const kind: CampaignAudienceKind = c.audienceKind ?? "segment";
  if (kind === "non_openers") {
    if (!c.sourceCampaignId) return "Pick the campaign whose non-openers to resend to";
    if (c.channel !== "email") return "Resend-to-non-openers is email-only";
  } else if (!c.segmentId) {
    return "Choose an audience segment";
  }
  if (!c.body?.trim()) return "Message body is required";
  if (c.channel === "email" && !c.subject?.trim()) return "Subject is required for email";
  if (c.channel !== "email" && c.body.length > SMS_MAX_LEN) return `Message is too long — keep ${c.channel === "sms" ? "SMS" : "WhatsApp"} under ${SMS_MAX_LEN} characters`;
  const abErr = validateAbTest(c.channel, c.abTest);
  if (abErr) return abErr;
  return null;
}

export async function listCampaigns(): Promise<Campaign[]> {
  const db = await getDb();
  return db.select().from(campaigns).orderBy(desc(campaigns.createdAt));
}

export async function getCampaign(id: number): Promise<Campaign | null> {
  const db = await getDb();
  const rows = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function createCampaign(input: CampaignInput, userId: number): Promise<number> {
  const db = await getDb();
  const kind: CampaignAudienceKind = input.audienceKind ?? "segment";
  const seg = kind === "segment" && input.segmentId ? await getSegment(input.segmentId) : null;
  const source = kind === "non_openers" && input.sourceCampaignId ? await getCampaign(input.sourceCampaignId) : null;
  const [row] = await db
    .insert(campaigns)
    .values({
      name: input.name,
      channel: input.channel,
      segmentId: kind === "segment" ? input.segmentId : null,
      segmentName: kind === "non_openers" ? (source ? `Non-openers of “${source.name}”` : null) : (seg?.name ?? null),
      templateId: input.templateId ?? null,
      subject: input.subject?.trim() || null,
      body: input.body,
      abTest: input.abTest?.enabled ? input.abTest : null,
      audienceKind: kind,
      sourceCampaignId: kind === "non_openers" ? (input.sourceCampaignId ?? null) : null,
      createdBy: userId,
    })
    .returning({ id: campaigns.id });
  return row!.id;
}

/** Copy a campaign into a fresh draft. `resend` makes a non-openers resend of a
 * finished email campaign (audience locked to its source); otherwise a plain
 * duplicate of the audience + content. designDoc is copied via a follow-up
 * updateDraft (createCampaign doesn't persist it). Returns the new id or an
 * error string the caller maps to a 400. */
export async function duplicateCampaign(
  sourceId: number,
  userId: number,
  opts: { resend?: boolean },
): Promise<{ id: number } | { error: string }> {
  const source = await getCampaign(sourceId);
  if (!source) return { error: "Campaign not found" };

  let id: number;
  if (opts.resend) {
    if (source.channel !== "email") return { error: "Resend to non-openers is email-only" };
    if (!["sent", "partial"].includes(source.status)) return { error: "Only a sent campaign can be resent" };
    id = await createCampaign(
      {
        name: `${source.name} — resend`,
        channel: "email",
        segmentId: null,
        subject: source.subject,
        body: source.body,
        audienceKind: "non_openers",
        sourceCampaignId: source.id,
      },
      userId,
    );
  } else {
    id = await createCampaign(
      {
        name: `${source.name} (copy)`,
        channel: source.channel,
        segmentId: source.segmentId,
        templateId: source.templateId,
        subject: source.subject,
        body: source.body,
        abTest: source.abTest as CampaignAbTest | null,
        audienceKind: "segment",
      },
      userId,
    );
  }
  // designDoc and the books block's picks follow in one draft edit. The picks
  // go with the resend too: its body carries the same {book_N_*} tokens.
  if (source.designDoc != null || source.bookPicks != null) {
    await updateDraft(id, {
      ...(source.designDoc != null ? { designDoc: source.designDoc } : {}),
      ...(source.bookPicks != null ? { bookPicks: source.bookPicks } : {}),
    });
  }
  return { id };
}

/** Content edits are draft-only — a scheduled campaign is immutable (cancel → duplicate). */
export async function updateDraft(id: number, patch: Partial<CampaignInput>): Promise<boolean> {
  const existing = await getCampaign(id);
  if (!existing || existing.status !== "draft") return false;
  const db = await getDb();
  const seg = patch.segmentId != null ? await getSegment(patch.segmentId) : null;
  await db
    .update(campaigns)
    .set({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.channel !== undefined ? { channel: patch.channel } : {}),
      // Leaving email clears any A/B config with it (A/B is email-only). The
      // wizard sends abTest:null alongside the channel switch, but heal here
      // too so drafts stuck from before the fix free themselves on their next
      // channel save instead of failing validateForSend forever.
      ...(patch.channel !== undefined && patch.channel !== "email" && patch.abTest === undefined
        ? { abTest: null }
        : {}),
      ...(patch.segmentId !== undefined ? { segmentId: patch.segmentId, segmentName: seg?.name ?? null } : {}),
      ...(patch.templateId !== undefined ? { templateId: patch.templateId } : {}),
      ...(patch.subject !== undefined ? { subject: patch.subject?.trim() || null } : {}),
      ...(patch.body !== undefined ? { body: patch.body } : {}),
      ...(patch.designDoc !== undefined ? { designDoc: patch.designDoc } : {}),
      ...(patch.bookPicks !== undefined ? { bookPicks: sanitiseBookPicks(patch.bookPicks) } : {}),
      ...(patch.abTest !== undefined ? { abTest: patch.abTest?.enabled ? patch.abTest : null } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(campaigns.id, id), eq(campaigns.status, "draft")));
  return true;
}

export async function deleteCampaign(id: number): Promise<boolean> {
  const existing = await getCampaign(id);
  if (!existing || !["draft", "canceled"].includes(existing.status)) return false;
  const db = await getDb();
  await db.delete(campaignSends).where(eq(campaignSends.campaignId, id));
  await db.delete(campaigns).where(eq(campaigns.id, id));
  return true;
}

/** Set a campaign live: `when` in the future → `scheduled`; null/past →
 * `sending` (the caller kicks the first batch). Returns the recipient count, or
 * null when the transition is not allowed.
 *
 * The audience is materialized ONCE — on the first draft→live transition — and
 * frozen as a criteria snapshot. Re-scheduling an already-live campaign (e.g.
 * "Send now" on a scheduled one) only changes the timing/status; it must NOT
 * re-run matchingKeys, or customers who have since left the segment would be
 * unioned back in and recipientCount would drift from the actual send rows. */
/** Non-openers of a finished email campaign: sent, never opened, never
 * clicked (MPP can suppress the pixel — a clicked recipient DID engage),
 * never unsubscribed. The resend audience. */
export async function nonOpenerKeys(sourceCampaignId: number): Promise<string[]> {
  const { rows } = await getClient().query<{ customerKey: string }>(
    `SELECT customer_key AS "customerKey" FROM campaign_sends
      WHERE campaign_id = $1 AND status = 'sent'
        AND opened_at IS NULL AND clicked_at IS NULL AND unsubscribed_at IS NULL
      ORDER BY customer_key`,
    [sourceCampaignId],
  );
  return rows.map((r) => r.customerKey);
}

/** What the report page needs to offer (or hide) the resend-to-non-openers
 * nudge: how many there are, and whether a resend already exists. */
export async function resendInfo(
  campaignId: number,
): Promise<{ nonOpeners: number; existingResendId: number | null }> {
  const client = getClient();
  const [count, existing] = await Promise.all([
    client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM campaign_sends
        WHERE campaign_id = $1 AND status = 'sent'
          AND opened_at IS NULL AND clicked_at IS NULL AND unsubscribed_at IS NULL`,
      [campaignId],
    ),
    client.query<{ id: number }>(`SELECT id FROM campaigns WHERE source_campaign_id = $1 LIMIT 1`, [campaignId]),
  ]);
  return { nonOpeners: count.rows[0]?.n ?? 0, existingResendId: existing.rows[0]?.id ?? null };
}

/** A/B test cohorts need enough recipients to mean anything at all. */
const AB_MIN_AUDIENCE = 8;
const AB_MIN_SAMPLE = 4;

/** Thrown when the audience can't be frozen right now (retry shortly) — the
 * schedule route maps it to a 409 with the message instead of a generic 500. */
export class AudienceBusyError extends Error {}

export async function scheduleCampaign(id: number, when: Date | null): Promise<number | null> {
  const campaign = await getCampaign(id);
  if (!campaign || !["draft", "scheduled"].includes(campaign.status)) return null;
  const kind: CampaignAudienceKind = campaign.audienceKind ?? "segment";
  if (kind === "segment" && !campaign.segmentId) return null;
  if (kind === "non_openers" && !campaign.sourceCampaignId) return null;

  const db = await getDb();
  const now = new Date();
  const isFuture = when != null && when.getTime() > now.getTime();

  // Already materialized (re-schedule / send-now on a scheduled campaign): keep
  // the frozen audience, just move the clock.
  if (campaign.status === "scheduled") {
    // Guard the status, like every other write in this file. getCampaign() above ran
    // on a separate connection (neon-http = no transaction), so the cron may have
    // flipped this campaign to 'sending' and stamped started_at in between. Unguarded,
    // this write reset it to 'scheduled' with started_at = NULL — and decideAbWinners
    // keys off `started_at + interval <= now()`, which NULL never satisfies, so an A/B
    // held remainder was stranded forever while the in-flight batch kept sending.
    const rows = await db
      .update(campaigns)
      .set({ status: isFuture ? "scheduled" : "sending", scheduledAt: when ?? now, startedAt: isFuture ? null : now, updatedAt: now })
      .where(and(eq(campaigns.id, id), eq(campaigns.status, "scheduled")))
      .returning({ id: campaigns.id });
    // Lost the race: it already went live. Surfaces as the route's normal 400 rather
    // than silently wedging the campaign.
    if (!rows.length) return null;
    return campaign.recipientCount;
  }

  // First go-live: freeze the audience and materialize the send rows.
  let keys: string[];
  let segmentName: string | null;
  let criteria = null as Campaign["criteria"];
  if (kind === "non_openers") {
    const source = await getCampaign(campaign.sourceCampaignId!);
    if (!source) return null;
    keys = await nonOpenerKeys(source.id);
    segmentName = `Non-openers of “${source.name}”`;
  } else {
    const seg = await getSegment(campaign.segmentId!);
    if (!seg) return null;
    // The audience is frozen exactly once, from a live customer_metrics scan.
    // Mid-recompute that table is being deleted + rebuilt (no transaction), so
    // freezing now would permanently lock in a near-empty recipient list.
    if (await isRecomputeRunning()) {
      throw new AudienceBusyError("Customer data is being refreshed — try sending again in a minute.");
    }
    // Manual segments have no rules — their audience is the hand-added member list.
    keys = seg.mode === "manual" ? await manualMemberKeys(seg.id) : await matchingKeys(seg.criteria);
    segmentName = seg.name;
    criteria = seg.criteria; // snapshot — segment edits no longer affect this campaign
  }

  // Subject A/B: split a deterministic sample between the variants and HOLD
  // the remainder for the winner (too-small audiences drop the test outright —
  // a 3-person "experiment" is noise wearing a lab coat).
  let ab: CampaignAbTest | null =
    campaign.abTest?.enabled && campaign.channel === "email" ? { ...campaign.abTest } : null;
  if (ab && keys.length < AB_MIN_AUDIENCE) ab = null;

  if (keys.length) {
    let values;
    if (ab) {
      // Order by a per-campaign hash — deterministic (re-runs pick the same
      // sample) but uncorrelated with alphabetical/customer ordering.
      const ordered = [...keys].sort((a, b) => fnv1a(`${id}:${a}`) - fnv1a(`${id}:${b}`) || (a < b ? -1 : 1));
      const sampleN = Math.min(keys.length, Math.max(AB_MIN_SAMPLE, Math.round((keys.length * ab.samplePct) / 100)));
      values = ordered.map((customerKey, i) =>
        i < sampleN
          ? { campaignId: id, customerKey, status: "pending" as const, variant: i % 2 === 0 ? ("a" as const) : ("b" as const) }
          : { campaignId: id, customerKey, status: "held" as const },
      );
      ab = { ...ab, phase: "testing" };
    } else {
      values = keys.map((customerKey) => ({ campaignId: id, customerKey }));
    }
    await db.insert(campaignSends).values(values).onConflictDoNothing();
  }

  // Guard the go-live flip on status='draft' (this branch only runs for drafts —
  // getCampaign() above saw draft, but that read was its own connection). Without
  // the guard, a cancel landing in between was overwritten and THE BROADCAST WENT
  // OUT AFTER A SUCCESSFUL CANCEL.
  const flipped = await db
    .update(campaigns)
    .set({
      status: isFuture ? "scheduled" : "sending",
      scheduledAt: when ?? now,
      startedAt: isFuture ? null : now,
      criteria,
      segmentName,
      abTest: ab,
      recipientCount: keys.length,
      updatedAt: now,
    })
    .where(and(eq(campaigns.id, id), eq(campaigns.status, "draft")))
    .returning({ id: campaigns.id });
  if (!flipped.length) {
    // Lost the race. If a cancel won, clear the rows we just materialized so a
    // canceled campaign isn't left holding a pending audience; if another
    // schedule won (double-click), the rows ARE its audience (same conflict
    // target) — leave them alone.
    const [cur] = await db.select({ status: campaigns.status }).from(campaigns).where(eq(campaigns.id, id));
    if (cur && (cur.status === "canceled" || cur.status === "draft")) {
      await db
        .delete(campaignSends)
        .where(and(eq(campaignSends.campaignId, id), inArray(campaignSends.status, ["pending", "held"])));
    }
    return null;
  }
  return keys.length;
}

/** Cancel: pending rows become skipped/canceled; already-sent rows stay sent. */
export async function cancelCampaign(id: number): Promise<boolean> {
  const campaign = await getCampaign(id);
  if (!campaign || !["draft", "scheduled", "sending"].includes(campaign.status)) return false;
  const db = await getDb();
  await db
    .update(campaignSends)
    .set({ status: "skipped", skipReason: "canceled", updatedAt: new Date() })
    // OPEN_SEND_STATUSES: a cancel mid-A/B-test must also kill the held remainder.
    .where(and(eq(campaignSends.campaignId, id), inArray(campaignSends.status, [...OPEN_SEND_STATUSES])));
  await db
    .update(campaigns)
    .set({ status: "canceled", completedAt: new Date(), updatedAt: new Date() })
    // Guard the status so a concurrent finalizeIfDone that already flipped this
    // to 'sent' isn't overwritten back to 'canceled' (TOCTOU on the read above).
    .where(and(eq(campaigns.id, id), inArray(campaigns.status, ["draft", "scheduled", "sending"])));
  await refreshCampaignCounters(id);
  return true;
}

export type SendEngagementFilter = "opened" | "clicked" | "unopened";

export async function listSends(
  campaignId: number,
  opts: { status?: CampaignSendStatus; engagement?: SendEngagementFilter; limit?: number; offset?: number } = {},
): Promise<{ rows: (CampaignSend & { customerName: string | null })[]; total: number }> {
  const client = getClient();
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  // Clamp: `offset` is interpolated into OFFSET below, so an out-of-range value (e.g.
  // ?offset=1e21 → "1e+21") would throw "bigint out of range" and 500. Bound it.
  const offset = Math.min(Math.max(Math.trunc(Number(opts.offset) || 0), 0), 1_000_000);
  const status = opts.status ?? null;
  // Fixed map — never interpolate caller input into SQL.
  const engagementWhere =
    opts.engagement === "opened"
      ? "AND s.opened_at IS NOT NULL"
      : opts.engagement === "clicked"
        ? "AND s.clicked_at IS NOT NULL"
        : opts.engagement === "unopened"
          ? "AND s.status = 'sent' AND s.opened_at IS NULL AND s.clicked_at IS NULL"
          : "";
  const { rows } = await client.query(
    `SELECT s.id, s.campaign_id AS "campaignId", s.customer_key AS "customerKey", s.status, s.variant,
            s.to_addr AS "toAddr", s.message_id AS "messageId", s.skip_reason AS "skipReason",
            s.error, s.sent_at AS "sentAt",
            s.opened_at AS "openedAt", s.clicked_at AS "clickedAt", s.unsubscribed_at AS "unsubscribedAt",
            s.created_at AS "createdAt", s.updated_at AS "updatedAt",
            coalesce(nullif(trim(coalesce(m.first_name,'')||' '||coalesce(m.last_name,'')),''), m.email, s.customer_key) AS "customerName",
            count(*) OVER ()::int AS total
       FROM campaign_sends s
       LEFT JOIN customer_metrics m ON m.customer_key = s.customer_key
      WHERE s.campaign_id = $1 AND ($2::text IS NULL OR s.status = $2) ${engagementWhere}
      ORDER BY s.updated_at DESC, s.id
      LIMIT ${limit} OFFSET ${offset}`,
    [campaignId, status],
  );
  const total = (rows[0] as { total?: number } | undefined)?.total ?? 0;
  return { rows: rows as unknown as (CampaignSend & { customerName: string | null })[], total };
}

export interface VariantStat {
  variant: "a" | "b";
  sent: number;
  opens: number;
  clicks: number;
}

export interface CampaignEngagement {
  perLink: { url: string; clicks: number; uniques: number }[];
  /** LIFETIME per-variant reach — after a decision this includes the released
   *  remainder, so it answers "how many got each subject", not "how did the
   *  test go". Use it for reach; never narrate a rate from it. */
  variants: VariantStat[];
  /** The TEST COHORT only (sent before the decision). This is the pair the
   *  verdict sentence may compare — see the note on the query below. */
  testVariants: VariantStat[];
  /** Recipients still waiting on the winner. Zero once a winner is decided. */
  heldCount: number;
  /** Recipients sent the winner SINCE the decision. Exact but running: a
   *  campaign still draining will grow this. Zero while testing. */
  releasedCount: number;
  /** Why recipients were skipped, commonest first. Empty when none were. */
  skipReasons: { reason: CampaignSkipReason; n: number }[];
}

/** Per-link click table + per-variant A/B performance for the report page.
 * Unique open/click/unsubscribe totals live on the campaign row's counters. */
export async function campaignEngagement(campaignId: number): Promise<CampaignEngagement> {
  const client = getClient();
  // The A/B cut-off. decideAbWinners() stamps the released remainder with
  // `variant = winner`, so from the decision onward a plain GROUP BY variant
  // reports the winner as (test cohort + remainder) — its rates diluted by
  // recipients who were never in the test. `cut` separates the two: the winner's
  // real test rate is what it drew BEFORE decidedAt. While still testing there
  // is no decidedAt, so the fallback is the engine's own decision clock
  // (started_at + decideAfterHours), which is in the future and lets every send
  // through — the correct answer for a test still running.
  const abCut = `
    SELECT COALESCE(
             (ab_test->>'decidedAt')::timestamptz,
             started_at + make_interval(hours => COALESCE((ab_test->>'decideAfterHours')::numeric::int, 0))
           ) AS cut,
           (ab_test->>'decidedAt')::timestamptz AS decided_at
      FROM campaigns WHERE id = $1`;
  const inTest = `(c.cut IS NULL OR s.sent_at < c.cut)`;
  const [links, variants, held, skips] = await Promise.all([
    client.query<{ url: string; clicks: number; uniques: number }>(
      `SELECT url, count(*)::int AS clicks, count(DISTINCT send_id)::int AS uniques
         FROM email_events WHERE campaign_id = $1 AND type = 'click' AND url IS NOT NULL
        GROUP BY url ORDER BY clicks DESC, url LIMIT 20`,
      [campaignId],
    ),
    client.query<VariantStat & { testSent: number; testOpens: number; testClicks: number }>(
      `WITH c AS (${abCut})
       SELECT s.variant,
              count(*) FILTER (WHERE s.status = 'sent')::int AS sent,
              count(*) FILTER (WHERE s.opened_at IS NOT NULL)::int AS opens,
              count(*) FILTER (WHERE s.clicked_at IS NOT NULL)::int AS clicks,
              count(*) FILTER (WHERE s.status = 'sent' AND ${inTest})::int AS "testSent",
              count(*) FILTER (WHERE s.opened_at IS NOT NULL AND ${inTest})::int AS "testOpens",
              count(*) FILTER (WHERE s.clicked_at IS NOT NULL AND ${inTest})::int AS "testClicks"
         FROM campaign_sends s CROSS JOIN c
        WHERE s.campaign_id = $1 AND s.variant IS NOT NULL
        GROUP BY s.variant ORDER BY s.variant`,
      [campaignId],
    ),
    client.query<{ held: number; released: number }>(
      `WITH c AS (${abCut})
       SELECT count(*) FILTER (WHERE s.status = 'held')::int AS held,
              -- status = 'sent' matters: the engine stamps sent_at on FAILED rows
              -- too (it writes status and sentAt together), so a sent_at window
              -- alone counted provider rejections as "received the winner".
              count(*) FILTER (WHERE s.status = 'sent' AND c.decided_at IS NOT NULL AND s.sent_at >= c.decided_at)::int AS released
         FROM campaign_sends s CROSS JOIN c
        WHERE s.campaign_id = $1`,
      [campaignId],
    ),
    client.query<{ reason: CampaignSkipReason; n: number }>(
      `SELECT skip_reason AS reason, count(*)::int AS n
         FROM campaign_sends
        WHERE campaign_id = $1 AND status = 'skipped' AND skip_reason IS NOT NULL
        GROUP BY 1 ORDER BY 2 DESC, 1`,
      [campaignId],
    ),
  ]);
  return {
    perLink: links.rows,
    variants: variants.rows.map((v) => ({ variant: v.variant, sent: v.sent, opens: v.opens, clicks: v.clicks })),
    testVariants: variants.rows.map((v) => ({
      variant: v.variant,
      sent: v.testSent,
      opens: v.testOpens,
      clicks: v.testClicks,
    })),
    heldCount: held.rows[0]?.held ?? 0,
    releasedCount: held.rows[0]?.released ?? 0,
    skipReasons: skips.rows,
  };
}

/**
 * The consent-mirror predicate behind the composer's "suppressed" estimate —
 * the same split canContact() makes, written as SQL over a key column.
 *
 * Deliberately NOT canContact() itself: that gate re-reads Omnisend live
 * whenever a mirrored status is stale, which is correct for one recipient at
 * send time and ruinous in bulk (a 300-person segment would fire up to 300
 * Omnisend GETs every time the wizard re-estimated). This reads what we already
 * hold — tags plus the mirror table — and nothing else, which is also what keeps
 * the read-only charter intact. The estimate is therefore "as of the last sync";
 * the per-recipient gate at send remains authoritative, and the wizard's caption
 * says both.
 *
 * `keyCol` is a SQL identifier this module supplies, never user input.
 */
function suppressedSql(channel: CampaignChannel, keyCol: string): string {
  // An email unsubscribe silences EMAIL only; "Do not contact" is the global
  // kill-switch. Blurring the two would over-count SMS suppression by every
  // contact who had ever unsubscribed from a newsletter.
  const omni =
    channel === "email"
      ? ` OR EXISTS (SELECT 1 FROM omnisend_contacts o WHERE o.customer_key = ${keyCol}
            AND (o.email_status = 'unsubscribed' OR o.status = 'unsubscribed'))`
      : "";
  return `(EXISTS (SELECT 1 FROM customer_tags t WHERE t.customer_key = ${keyCol} AND t.tag = ANY($2))${omni})`;
}

/** The tags that block this channel, mirrored from lib/messaging/consent.ts. */
function blockingTags(channel: CampaignChannel): string[] {
  return channel === "email" ? [DO_NOT_CONTACT_TAG, EMAIL_UNSUBSCRIBED_TAG] : [DO_NOT_CONTACT_TAG];
}

/** How many of these customers a send would skip for consent, from the mirror
 * (see suppressedSql). Used for the resend audience, whose keys are already
 * materialized send rows rather than a segment. */
export async function countSuppressed(keys: string[], channel: CampaignChannel): Promise<number> {
  if (!keys.length) return 0;
  const { rows } = await getClient().query<{ n: number }>(
    `SELECT count(*)::int AS n FROM unnest($1::text[]) AS k(key)
      WHERE ${suppressedSql(channel, "k.key")}`,
    [keys, blockingTags(channel)],
  );
  return rows[0]?.n ?? 0;
}

export interface AudienceEstimate {
  /** Everyone in the segment. */
  total: number;
  /** Of those, how many have an address on this channel. */
  reachable: number;
  /** Of the REACHABLE, how many the consent mirror would skip today. Counted
   *  within the reachable set so the two numbers answer one question: "312 · 9
   *  suppressed" means nine of those 312, not nine from somewhere else. */
  suppressed: number;
}

/** Audience size for the composer: total segment members, how many are
 * reachable on the chosen channel (email/phone on file), and how many of those
 * are already opted out. Consent is still RE-checked per recipient at send —
 * this is an estimate from what we hold, not a promise. */
export async function estimateAudience(
  segmentId: number,
  channel: CampaignChannel,
): Promise<AudienceEstimate | null> {
  const seg = await getSegment(segmentId);
  if (!seg) return null;
  const keys = seg.mode === "manual" ? await manualMemberKeys(seg.id) : await matchingKeys(seg.criteria);
  const total = seg.mode === "manual" ? keys.length : await countMatching(seg.criteria);
  if (!keys.length) return { total, reachable: 0, suppressed: 0 };
  const client = getClient();
  const reach =
    channel === "email"
      ? `SELECT customer_key FROM customer_metrics
          WHERE customer_key = ANY($1) AND email IS NOT NULL AND email <> ''`
      : `SELECT customer_key FROM customer_contact
          WHERE customer_key = ANY($1) AND phone IS NOT NULL AND phone <> ''`;
  // One round trip: the suppression count is a FILTER over the same scan, not a
  // second query over a list of keys we'd have to ship back and forth.
  const { rows } = await client.query<{ reachable: number; suppressed: number }>(
    `WITH reach AS (${reach})
     SELECT count(*)::int AS reachable,
            count(*) FILTER (WHERE ${suppressedSql(channel, "reach.customer_key")})::int AS suppressed
       FROM reach`,
    [keys, blockingTags(channel)],
  );
  return { total, reachable: rows[0]?.reachable ?? 0, suppressed: rows[0]?.suppressed ?? 0 };
}

/** Recompute the cached counters from campaign_sends (mirrors automation refreshStats). */
export async function refreshCampaignCounters(id: number): Promise<void> {
  await getClient().query(
    `UPDATE campaigns c SET
       sent_count    = (SELECT count(*) FROM campaign_sends s WHERE s.campaign_id = c.id AND s.status = 'sent'),
       failed_count  = (SELECT count(*) FROM campaign_sends s WHERE s.campaign_id = c.id AND s.status = 'failed'),
       skipped_count = (SELECT count(*) FROM campaign_sends s WHERE s.campaign_id = c.id AND s.status = 'skipped'),
       updated_at = now()
     WHERE c.id = $1`,
    [id],
  );
}

export interface CampaignKpis {
  sent30d: number;
  failed30d: number;
  scheduled: number;
  campaignsRun: number;
}

export async function campaignKpis(): Promise<CampaignKpis> {
  const { rows } = await getClient().query<CampaignKpis>(
    `SELECT
       (SELECT count(*)::int FROM campaign_sends WHERE status = 'sent' AND sent_at >= now() - interval '30 days') AS "sent30d",
       (SELECT count(*)::int FROM campaign_sends WHERE status = 'failed' AND updated_at >= now() - interval '30 days') AS "failed30d",
       (SELECT count(*)::int FROM campaigns WHERE status IN ('scheduled','sending')) AS "scheduled",
       (SELECT count(*)::int FROM campaigns WHERE status IN ('sent','partial','failed')) AS "campaignsRun"`,
  );
  return rows[0] ?? { sent30d: 0, failed30d: 0, scheduled: 0, campaignsRun: 0 };
}
