import { NextRequest, NextResponse } from "next/server";
import { runPipeline } from "@/lib/pipeline";
import { runDueDigests } from "@/lib/messaging/notifications";
import { runDueAutomations } from "@/lib/automation/engine";
import { isPluginEnabled } from "@/lib/plugins";
import { syncCampaigns } from "@/lib/omnisend/campaigns";
import { isOmnisendConfigured } from "@/lib/settings";
import { secretsMatch } from "@/lib/auth/auth";
import { handleApiError } from "@/lib/net/api-error";
import { enterRequestContext } from "@/lib/observability/context";
import { withHeartbeat } from "@/lib/observability/heartbeat";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

/**
 * Time budget. This route runs FIFTEEN things in sequence, and the last two
 * (Google Calendar + Tasks sync) have no other driver — no scheduler job
 * targets them directly. A hard timeout is NOT a catchable error: it skips every
 * per-step try/catch below and logs nothing, so an overrun in an earlier step
 * silently means Google sync simply never ran, indefinitely.
 *
 * So the heavy, unbounded-by-nature steps get an explicit slice each and the tail
 * keeps a reserve. Leaving work undone is safe — every step resumes next tick.
 *
 * TWO NUMBERS CHANGED HERE, and the second is the one that matters.
 *
 * maxDuration was 300 while /api/pipeline, /api/recompute and the two segment
 * routes have long declared 800 — so the platform allowed nearly three times what
 * this route, which does strictly more work, was asking for. Last night it used
 * 255 of its 300 seconds.
 *
 * But a bigger ceiling alone would have changed nothing, because step 1 was
 * granted `msLeft() - SYNC_RESERVE_MS` — i.e. EVERYTHING except a 20s tail. At
 * 300s that was 280s for one step and ~20s for the other fourteen, whose own
 * nominal budgets sum to 235s. Raising the ceiling would simply have handed step
 * 1 a bigger share of the same squeeze. PIPELINE_RESERVE_MS holds back a real
 * share for the tail, so the fourteen steps behind the sync have room that the
 * sync cannot take.
 */
const PIPELINE_RESERVE_MS = 240_000;
const AUTOMATION_BUDGET_MS = 80_000;
const CAMPAIGN_BUDGET_MS = 80_000;
/**
 * Slice for the Omnisend consent refresh. It paginates the whole contact list
 * with no natural bound and sits AHEAD of the Google syncs, so it was the one
 * heavy step that could eat the tail of the function. Resumable, so a list too
 * big for one slice is finished over successive ticks rather than truncated.
 */
const CONSENT_BUDGET_MS = 45_000;
/** Slice for the read-only Omnisend campaign-stat refresh — another unbounded
 * cursor walk sitting ahead of the Google syncs. */
const CAMPAIGN_STATS_BUDGET_MS = 30_000;
const CONSENT_CURSOR = "omnisend_consent";
/** Resume point for the budgeted campaign-stat refresh. Without it a truncated
 * pass restarted at page 1 every night, so on any night the cron ran long the
 * tail of the campaign list was never refreshed again — while the log said
 * "resuming tomorrow". */
const CAMPAIGN_CURSOR = "omnisend_campaigns";
/** Stop starting new per-account Google syncs once this little is left. */
const SYNC_RESERVE_MS = 20_000;

/** Below this, the weekly backup self-test is skipped rather than started.
 * It downloads and verifies a whole restore chain and cannot take a budget, so
 * starting it late means a platform kill that also takes out the Google
 * Calendar and Tasks syncs sitting behind it. */
const SELF_TEST_MIN_MS = 60_000;

/**
 * The nightly job, by hand — the scheduler runs the same steps at 02:00. Runs
 * the incremental pipeline: sync changed orders → recompute analytics →
 * refresh segments → push enabled, then emails task/reorder digests to owners
 * (§9). The caller sends `Authorization: Bearer <CRON_SECRET>` when it is set.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  // These endpoints are on the public allowlist; without a secret in
  // production anyone could trigger them, so refuse instead of running open.
  if (!secret && process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  if (secret && !secretsMatch(req.headers.get("authorization"), `Bearer ${secret}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  // Wall clock for the whole invocation — the Google syncs at the tail check it
  // before starting another account, so a slow earlier step degrades them
  // gracefully (fewer accounts this run) instead of the platform killing the
  // function mid-flight and skipping them entirely.
  const startedAt = Date.now();
  const outOfTime = () => Date.now() - startedAt > (maxDuration * 1000 - SYNC_RESERVE_MS);
  /** Milliseconds left on this invocation. Budgeted steps size their slice from
   * this, so a slow predecessor shrinks them instead of pushing them over. */
  const msLeft = () => maxDuration * 1000 - (Date.now() - startedAt);
  // Correlate every error this tick raises (across all seven steps) to one id —
  // cron work never passes the auth funnel, so it enters the context itself.
  enterRequestContext({
    requestId: req.headers.get("x-request-id") ?? undefined,
    path: "/api/cron",
    method: "GET",
  });
  try {
    // Heartbeat around the whole nightly run. This is THE job that was killed at
    // the platform time limit six nights running with nobody the wiser: a kill
    // raises nothing catchable, so the only trace it leaves is a success that
    // never arrived — which is precisely what a heartbeat records.
    //
    // Every step below is isolated in its own try/catch so one failure can't skip
    // the rest, which means this handler returns normally even when the pipeline
    // died. So the pipeline's own error is handed to the heartbeat explicitly;
    // otherwise a night with no recompute would still be filed as healthy.
    const payload = await withHeartbeat(
      "/api/cron",
      async () => {
      // Isolate the pipeline like every other step below: a throw from
      // materialize/push/settings must not skip digests, automations, backups and
      // calendar/task sync — this daily cron is their only driver.
      let result: Awaited<ReturnType<typeof runPipeline>> | null = null;
      let pipelineError: string | null = null;
      try {
        // Budgeted against this invocation's own clock. Unbudgeted, the sync's
        // optional integrity sweeps ate all 300s, the platform killed the
        // function mid-listing, and recompute — plus the digests, automations and
        // backups below it — never ran at all. For a week.
        // Bounded by BOTH the clock and a share, so the fourteen steps after it
        // are not left with the 20s tail they used to get.
        result = await runPipeline({
          type: "incremental",
          trigger: "scheduled",
          budgetMs: Math.max(0, msLeft() - SYNC_RESERVE_MS - PIPELINE_RESERVE_MS),
        });
      } catch (err) {
        console.error("[cron] pipeline failed:", err);
        pipelineError = err instanceof Error ? err.message : "pipeline failed";
      }
      // Digests run after recompute so reorder statuses are fresh. Never fail the
      // cron on a notification error.
      let notifications = { computed: 0, sent: 0 };
      try {
        notifications = await runDueDigests();
      } catch (err) {
        console.error("[cron] digests failed:", err);
      }
      // Automations run after recompute/segments so triggers see fresh metrics.
      // Wrapped so an engine error never fails the cron.
      let automations = null;
      try {
        // Skip when the Automation plugin is off (ADR 0014). The daily run does
        // the FULL enroll pass (segment scans); the */5 cron handles event
        // triggers + advancement between daily runs.
        if (await isPluginEnabled("automation")) {
          // Bounded by what is LEFT, not by a constant. Steps 1, 5, 6 and 7 all
          // take `min(constant, msLeft() - reserve)`; these two took the bare
          // constant, so on a tick where the sync had already used most of the
          // 300s they were still granted 80 and 60 seconds. That is the shape
          // that caused the seven-day outage: optional work handed a budget the
          // function no longer had, and killed mid-flight taking the rest with it.
          automations = await runDueAutomations({
            enroll: "all",
            budgetMs: Math.max(0, Math.min(AUTOMATION_BUDGET_MS, msLeft() - SYNC_RESERVE_MS)),
          });
        }
      } catch (err) {
        console.error("[cron] automations failed:", err);
      }
      // In-app broadcast campaigns — the 5-minute /api/cron/campaigns is the
      // primary driver; this daily pass is belt-and-braces so a paused cron
      // schedule can't strand a scheduled campaign.
      let broadcasts: unknown = null;
      try {
        if (await isPluginEnabled("campaigns")) {
          const { runDueCampaigns } = await import("@/lib/campaigns/engine");
          // Belt-and-braces only — the */5 cron is the primary driver — so it does
          // NOT need the 250s default, which would eat this function whole.
          broadcasts = await runDueCampaigns({
            budgetMs: Math.max(0, Math.min(CAMPAIGN_BUDGET_MS, msLeft() - SYNC_RESERVE_MS)),
          });
        }
      } catch (err) {
        console.error("[cron] broadcast campaigns failed:", err);
      }
      // Sweep abandoned sync runs. Serverless full syncs die at the function time
      // limit without closing their row, leaving status='running' forever. The
      // status endpoint heals the LATEST such row so the banner stops spinning,
      // but a stale row that a newer run has since overtaken is invisible to it —
      // and anything reading sync_runs for "is a sync running" would believe it.
      // Doing the unfiltered sweep here keeps it off the polling path.
      try {
        const { getClient } = await import("@/db");
        const { rows } = await getClient().query<{ id: number }>(
          `UPDATE sync_runs SET status = 'error', finished_at = now(),
             error = 'Presumed dead: no completion after 2h. Serverless full syncs exceed the time limit - run pnpm backfill from a machine.'
           WHERE status = 'running' AND started_at < now() - interval '2 hours'
           RETURNING id`,
        );
        if (rows.length) console.info(`[cron] closed ${rows.length} abandoned sync run(s)`);
      } catch (err) {
        console.error("[cron] abandoned-sync sweep failed:", err);
      }
      // Error-log hygiene: drop resolved rows after 30 days, everything after 90.
      // Wrapped so a purge failure never fails the cron.
      try {
        const { purgeErrorLogs } = await import("@/lib/observability/error-log");
        await purgeErrorLogs();
      } catch (err) {
        console.error("[cron] error-log purge failed:", err);
      }
      // Store events: one row per order event, so a busy shop writes thousands a
      // month. Kept 13 months (a year plus a month, so a year-on-year comparison
      // still has last year's month to read). Wrapped like the others — retention
      // hygiene must never be the thing that fails the nightly run.
      try {
        const { purgeOldStoreEvents } = await import("@/lib/woo/store-events");
        await purgeOldStoreEvents();
      } catch (err) {
        console.error("[cron] store-event purge failed:", err);
      }
      // Bell notifications: they carry a customer's name, their address in the
      // href and 140 characters of what they wrote, and nothing ever deleted them
      // except a user clearing their own bell. Indefinite retention of content the
      // subject never expected to be filed. Same wrapping as the rest.
      try {
        const { purgeOldNotifications } = await import("@/lib/messaging/notify");
        await purgeOldNotifications();
      } catch (err) {
        console.error("[cron] notification purge failed:", err);
      }
      // Error-spike watchdog: alerts admins when the count of DISTINCT active
      // errors jumps vs the previous hour. Cheap (two aggregate reads) and
      // wrapped — the watchdog must never fail the cron it watches.
      try {
        const { checkErrorSpike } = await import("@/lib/observability/error-alerts");
        await checkErrorSpike();
      } catch (err) {
        console.error("[cron] error-spike check failed:", err);
      }
      // Read-only Omnisend campaign-stat refresh. Gated on an API key and wrapped
      // so an Omnisend outage never fails the cron (mirrors digests/automations).
      let campaigns: { scanned: number; upserted: number; truncated: boolean; nextAfter: string | null } | { error: string } | null = null;
      try {
        // Budgeted from the time ACTUALLY left, like the consent refresh below.
        // A fixed slice protects nothing: if the steps above have already spent
        // most of the function, granting this one a constant puts it through the
        // ceiling and kills the Google syncs behind it. Truncating is safe here —
        // this is a read-only refresh of a stats mirror, so a short pass leaves
        // older campaigns on yesterday's numbers rather than corrupting anything.
        if (await isOmnisendConfigured()) {
          const { readSyncCursor, writeSyncCursor } = await import("@/lib/runtime/sync-cursor");
          const slice = Math.max(0, Math.min(CAMPAIGN_STATS_BUDGET_MS, msLeft() - SYNC_RESERVE_MS));
          // Resumed from where the last budgeted pass stopped, exactly like the
          // consent refresh below. A completed pass writes null, so the cycle
          // starts over rather than sticking at the old tail.
          campaigns = await syncCampaigns({ budgetMs: slice, after: await readSyncCursor(CAMPAIGN_CURSOR) });
          await writeSyncCursor(CAMPAIGN_CURSOR, campaigns.nextAfter, campaigns.scanned);
          if (campaigns.truncated) console.warn(`[cron] campaign stats hit their budget after ${campaigns.scanned} — resuming tomorrow`);
        }
      } catch (err) {
        console.error("[cron] campaign sync failed:", err);
        campaigns = { error: err instanceof Error ? err.message : "campaign sync failed" };
      }
      // Subscription-status refresh (READ-only). Nothing was ever scheduled to
      // re-read who has unsubscribed — the mirror the consent gate trusts was
      // populated only when someone happened to click a button, so an unsubscribe
      // could stay invisible indefinitely while the app kept emailing them. This
      // bounds that to a day; `canContact` re-reads a single contact on demand
      // when what we hold is older than a few hours. Isolated: an Omnisend outage
      // must never fail the nightly run.
      //
      // BUDGETED AND RESUMABLE. This step walks every Omnisend contact 250 at a
      // time with no natural bound, and it sits ahead of the Google Calendar and
      // Tasks syncs that nothing else drives. Unbounded, a big enough list simply
      // eats the rest of the function — and because a platform kill is not a
      // catchable error, that failure is completely silent and repeats every
      // night. The cursor is what makes the budget safe: without it a
      // budget-limited pass would restart at page 1 each night and never reach
      // the tail, so unsubscribes near the end of the list would stay invisible
      // forever — the precise harm this step was added to prevent.
      let consent:
        | { scanned: number; matched: number; done: boolean }
        | { error: string }
        | null = null;
      try {
        // The slice must come out of the time that is ACTUALLY left, not a fixed
        // 45s. A constant budget protects nothing: if the steps above have already
        // spent 280 of the 300 seconds, granting this one another 45 puts it right
        // through the ceiling and kills the Google syncs behind it — the exact
        // failure the budget was added for. `slice` can go to zero, and zero is a
        // real instruction here: enrichFromOmnisend does one page and hands back a
        // cursor (it reads the budget with `!= null`, not truthiness, precisely so
        // that works).
        const slice = Math.max(0, Math.min(CONSENT_BUDGET_MS, msLeft() - SYNC_RESERVE_MS));
        if (await isOmnisendConfigured()) {
          const { enrichFromOmnisend } = await import("@/lib/omnisend/enrich");
          const { readSyncCursor, writeSyncCursor } = await import("@/lib/runtime/sync-cursor");
          const r = await enrichFromOmnisend({
            budgetMs: slice,
            after: await readSyncCursor(CONSENT_CURSOR),
          });
          await writeSyncCursor(CONSENT_CURSOR, r.nextAfter, r.scanned);
          consent = { scanned: r.scanned, matched: r.matched, done: r.done };
          if (!r.done) console.warn(`[cron] consent refresh hit its budget after ${r.scanned} contacts — resuming next tick`);
        }
      } catch (err) {
        console.error("[cron] Omnisend consent refresh failed:", err);
        consent = { error: err instanceof Error ? err.message : "consent refresh failed" };
      }
      // Scheduled backups (weekly full, daily incremental) — silent no-op when
      // Google Drive isn't connected; a Drive outage never fails the cron.
      let backup: { runId: number; sizeBytes: number } | { error: string } | null = null;
      try {
        const { runDueBackup } = await import("@/lib/backup/core");
        // Budgeted from the time actually left. A killed dump leaves nothing
      // uploaded and a run marked failed, which is recoverable; an UNbudgeted one
      // also takes the Google syncs behind it down with it.
      const r = await runDueBackup({ budgetMs: Math.max(0, msLeft() - SYNC_RESERVE_MS) });
        if (r) backup = { runId: r.runId, sizeBytes: r.sizeBytes };
      } catch (err) {
        console.error("[cron] backup failed:", err);
        backup = { error: err instanceof Error ? err.message : "backup failed" };
      }
      // Weekly restore self-test: prove the latest chain downloads, decrypts and
      // matches its manifests (read-only; alerts admins itself on failure).
      //
      // SKIPPED rather than started when the tail is gone. It walks the whole
      // restore chain — a full plus up to ~28 incrementals, given /api/cron/backup
      // runs every 6h — downloading, decrypting and parsing each archive, and it
      // takes no budget because runBackupSelfTest has no way to accept one.
      // Starting that with seconds left is a platform kill, which is not
      // catchable: the Google Calendar and Tasks syncs immediately below it are
      // driven from nowhere else, so they simply never run.
      //
      // A skip is genuinely free. The watermark is stamped only by the two exit
      // paths inside runBackupSelfTest, so a killed run records NOTHING and is
      // retried tomorrow — meaning an oversized self-test would otherwise eat
      // gcal + gtasks every single night, not just weekly. Deferring one night
      // costs nothing against a 6.5-day cadence.
      try {
        if (msLeft() < SELF_TEST_MIN_MS) {
          console.warn(`[cron] skipping the backup self-test — only ${Math.round(msLeft() / 1000)}s left`);
        } else {
          const { runDueSelfTest } = await import("@/lib/backup/core");
          await runDueSelfTest();
        }
      } catch (err) {
        console.error("[cron] backup self-test failed:", err);
      }

      // Two-way Google Calendar sync for every connected user; a failure on one
      // account never fails the cron (or the others).
      let gcal: { accounts: number; pulled: number; pushed: number } | { error: string } | null = null;
      try {
        const { listActiveGcalAccounts } = await import("@/lib/gcal/accounts");
        const { syncUserCalendar } = await import("@/lib/gcal/sync");
        const accounts = await listActiveGcalAccounts();
        let pulled = 0;
        let pushed = 0;
        let synced = 0;
        for (const a of accounts) {
          if (outOfTime()) {
            console.warn(`[cron] gcal sync out of time after ${synced}/${accounts.length} accounts — rest resume tomorrow`);
            break;
          }
          try {
            const r = await syncUserCalendar(a.userId);
            pulled += r.pulled;
            pushed += r.pushed;
            synced++;
          } catch (e) {
            console.error(`[cron] gcal sync failed for user ${a.userId}:`, e);
          }
        }
        if (accounts.length) gcal = { accounts: accounts.length, pulled, pushed };
      } catch (err) {
        console.error("[cron] gcal sync failed:", err);
        gcal = { error: err instanceof Error ? err.message : "gcal sync failed" };
      }

      // Google Tasks two-way sync — only users who opted in; per-user failures are
      // isolated the same way as the calendar sync.
      let gtasks: { accounts: number; pushed: number; pulled: number } | { error: string } | null = null;
      try {
        const { listTasksSyncAccounts } = await import("@/lib/gcal/accounts");
        const { syncUserTasks } = await import("@/lib/gtasks/sync");
        const accounts = await listTasksSyncAccounts();
        let pushed = 0;
        let pulled = 0;
        let synced = 0;
        for (const a of accounts) {
          if (outOfTime()) {
            console.warn(`[cron] gtasks sync out of time after ${synced}/${accounts.length} accounts — rest resume tomorrow`);
            break;
          }
          try {
            const r = await syncUserTasks(a.userId);
            pushed += r.pushed;
            pulled += r.pulled;
            synced++;
          } catch (e) {
            console.error(`[cron] gtasks sync failed for user ${a.userId}:`, e);
          }
        }
        if (accounts.length) gtasks = { accounts: accounts.length, pushed, pulled };
      } catch (err) {
        console.error("[cron] gtasks sync failed:", err);
        gtasks = { error: err instanceof Error ? err.message : "gtasks sync failed" };
      }

        return { ok: !pipelineError, ...(result ?? {}), pipelineError, notifications, automations, broadcasts, campaigns, consent, backup, gcal, gtasks };
      },
      { failure: (p) => p.pipelineError },
    );
    return NextResponse.json(payload);
  } catch (err) {
    return handleApiError(err, { tag: "[cron] GET failed:" });
  }
}
