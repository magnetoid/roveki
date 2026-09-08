import { NextRequest, NextResponse } from "next/server";
import { runDueCampaigns } from "@/lib/campaigns/engine";
import { runDueAutomations } from "@/lib/automation/engine";
import { isPluginEnabled } from "@/lib/plugins";
import { secretsMatch } from "@/lib/auth/auth";
import { checkErrorSpike, checkDataFreshness, checkOverdueJobs } from "@/lib/observability/error-alerts";
import { claimRecomputeIfDue, claimSelfHealIfOverdue, getRecomputeState, pendingAgeMs } from "@/lib/analytics/recompute-queue";
import { recomputeAndMaterialize, RECOMPUTE_RESERVE_MS } from "@/lib/pipeline";
import { isSyncRunning } from "@/lib/woo/sync";
import { withHeartbeat } from "@/lib/observability/heartbeat";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** 5-minute Vercel Cron (see vercel.json). Drains due campaign sends AND
 * advances automation enrollments — with EVENT-trigger enrollment only, so a
 * tag_added / reorder_due / lifecycle enrolment (e.g. a landing-page lead)
 * starts within one tick instead of waiting for the daily 2am full run. The
 * daily /api/cron does the full-enroll pass (segment matching-key scans).
 * Auth mirrors /api/cron. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret && (process.env.NODE_ENV === "production" || process.env.VERCEL)) {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  if (secret && !secretsMatch(req.headers.get("authorization"), `Bearer ${secret}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  // Every step inside runTick() is isolated in its own try/catch, so this
  // handler returns 200 whatever happens — which is right for a cron, and which
  // is also why the heartbeat is told about the failed steps explicitly. A tick
  // where nothing worked must not record a clean success; that is the blind spot
  // heartbeats exist to remove.
  const out = await withHeartbeat("/api/cron/campaigns", runTick, {
    failure: (r) => (r.failures.length ? `failed step(s): ${r.failures.join(", ")}` : null),
  });
  return NextResponse.json(out);
}

interface TickResult extends Record<string, unknown> {
  ok: boolean;
  failures: string[];
}

/**
 * Wall clock this tick may still spend, against the platform's maxDuration.
 *
 * Every step below used to take a CONSTANT slice, so a broadcast that legally
 * drained its 210s left the recompute ~20s of a job whose own code reserves 60s
 * (RECOMPUTE_RESERVE_MS, measured). Overrunning is not a caught error — the
 * platform kills the function, skipping every try/catch after it. That took out
 * checkDataFreshness and checkOverdueJobs, which run NOWHERE else: the app's
 * only "is anything else wedged?" reporting, silent for the length of the
 * broadcast, and repeating every 5 minutes because a killed tick records no
 * success and leaves the data overdue.
 *
 * Worse, runRecompute DELETEs customer_metrics before rebuilding it and the
 * neon-http driver has no transactions, so a mid-rebuild kill leaves the table
 * half-emptied with the recompute lock stranded for its TTL.
 */
const TICK_BUDGET_MS = 300_000;
/** Enough for the two watchdogs — cheap aggregate reads — to always be reached. */
const WATCHDOG_RESERVE_MS = 10_000;

async function runTick(): Promise<TickResult> {
  const startedAt = Date.now();
  const msLeft = () => TICK_BUDGET_MS - (Date.now() - startedAt);
  const failures: string[] = [];
  const out: TickResult = { ok: true, failures };
  try {
    // 210s of the 300s budget: the per-row deadline check inside processClaimed
    // stops draining at the cutoff (reverting unsent claimed rows to pending), so
    // automations below always get their ~90s instead of starving behind a large
    // broadcast and the function never runs into the platform kill mid-batch.
    if (await isPluginEnabled("campaigns")) out.campaigns = await runDueCampaigns({ budgetMs: 210_000 });
    else out.campaigns = "plugin off";
  } catch (err) {
    console.error("[cron] campaigns failed:", err);
    out.campaigns = "error";
    failures.push("campaigns");
  }
  // Isolated from campaigns: a long broadcast degrades automation latency to the
  // next tick, never fails it. The remaining wall clock (minus a 20s reserve
  // before the 300s platform kill) is passed as a hard budget — an UNbudgeted
  // run here could be killed mid-send-step, and the fail-closed stale reaper
  // then marks those claimed actions failed, i.e. customers silently skipped,
  // repeating every tick while a big broadcast drains.
  try {
    if (await isPluginEnabled("automation")) {
      out.automations = await runDueAutomations({
        enroll: "events",
        // Leaves the recompute its measured reserve and the watchdogs theirs,
        // instead of the flat 20s tail this used to hand back.
        budgetMs: Math.max(0, msLeft() - RECOMPUTE_RESERVE_MS - WATCHDOG_RESERVE_MS),
      });
    } else out.automations = "plugin off";
  } catch (err) {
    console.error("[cron] automations (fast tick) failed:", err);
    out.automations = "error";
    failures.push("automations");
  }
  // Error-spike watchdog. It belongs on a FREQUENT tick: it compares this hour's
  // new errors against last hour's, so running it only on the 02:00 daily (its
  // original home) meant a 10:00 incident was never noticed — by the time the
  // check ran, the windows it compares had rolled past the outage entirely. Its
  // own 60-minute alert throttle keeps a 5-minute cadence from being noisy.
  try {
    out.errorSpike = await checkErrorSpike();
  } catch (err) {
    console.error("[cron] error-spike check failed:", err);
    out.errorSpike = "error";
    failures.push("error-spike");
  }

  // Catch-up recompute. Order pushes mark durable intent and recompute inline
  // when the shared debounce allows — but the LAST order of a burst usually
  // can't (it lands inside the debounce window, or while another instance holds
  // the lock), and nothing more arrives to trigger a retry. Without this tick
  // that order stayed out of metrics, RFM and segments until the 02:00 cron:
  // hours of "the dashboard doesn't show today's sales".
  //
  // It runs here rather than on its own schedule because this cron already fires
  // every 5 minutes; the cost when nothing is pending is a single indexed read.
  try {
    if (isSyncRunning()) {
      out.recompute = "sync running";
    } else if (msLeft() < RECOMPUTE_RESERVE_MS + WATCHDOG_RESERVE_MS) {
      // Checked BEFORE claiming. Claiming and then being killed is the worst of
      // both: the claim is consumed, the rebuild is half-done, and the tick that
      // would have reported it never gets there. Deferring costs one tick — and
      // the self-heal below re-claims it next time regardless, because the data
      // is still overdue.
      console.warn(`[cron] skipping the catch-up recompute — only ${Math.round(msLeft() / 1000)}s left of the tick`);
      out.recompute = "deferred: out of time";
    } else {
      // TWO reasons to rebuild, because one of them was blind to the outage.
      //
      //  - Something WROTE and marked intent. Right for a burst of orders, and
      //    useless during the freeze: nothing was pending, because the recompute
      //    step was never reached, so nothing ever marked intent.
      //  - The DATA is older than a missed night. Nothing has to remember to
      //    write this — the rows carry their own rebuild time. This is the
      //    self-heal, and it is what turns a ≤24h wait for the 02:00 cron (the
      //    very job that had stopped) into a ~5-minute recovery.
      const claimed = await claimRecomputeIfDue();
      const selfHeal = claimed ? null : await claimSelfHealIfOverdue();
      const startedAtRecompute = claimed ?? selfHeal;
      if (!startedAtRecompute) {
        out.recompute = "nothing pending";
      } else {
        if (selfHeal) {
          // Loud, every time. A pipeline being silently repaired every five
          // minutes while its nightly driver stays broken is the same disease in
          // a nicer costume. The heartbeat watchdog reports the cause; this
          // reports that the symptom had to be patched again.
          console.warn("[cron] derived data is overdue and nothing was queued — forcing a rebuild (self-heal)");
          out.selfHealed = true;
        }
        // The claim time goes IN; recording success is recomputeAndMaterialize's
        // job now, so this route and the nightly pipeline can't drift apart on
        // whether the run was recorded (they did, for months — only this one
        // recorded, and the nightly one is the primary driver).
        const { recompute } = await recomputeAndMaterialize("scheduled", { claimedAt: startedAtRecompute });
        out.recompute = recompute.status;
      }
    }
    // Surface how far behind derived data is, so a wedged pipeline is visible in
    // the cron's own response rather than only as numbers that look wrong.
    out.derivedDataBehindMs = pendingAgeMs(await getRecomputeState());
  } catch (err) {
    console.error("[cron] catch-up recompute failed:", err);
    out.recompute = "error";
    failures.push("recompute");
  }

  // Watchdog LAST, so it measures the state after this tick's own catch-up
  // attempt — otherwise a recompute that just succeeded here would still be
  // reported as behind.
  try {
    out.dataFreshness = await checkDataFreshness();
  } catch (err) {
    console.error("[cron] data-freshness check failed:", err);
    out.dataFreshness = "error";
    failures.push("data-freshness");
  }

  // Overdue-job watchdog. It lives on THIS tick and not the daily one for the
  // reason the daily one exists to prove: the job most likely to be silently
  // dead is the daily job, and a watchdog it hosts can only report on nights it
  // actually runs. Five minutes is also the resolution at which a stopped
  // 5-minute cron is worth knowing about.
  try {
    out.overdueJobs = await checkOverdueJobs();
  } catch (err) {
    console.error("[cron] overdue-job check failed:", err);
    out.overdueJobs = "error";
    failures.push("overdue-jobs");
  }
  return out;
}
