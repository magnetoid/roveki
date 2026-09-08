import { runSync, syncContacts, type SyncResult } from "@/lib/woo/sync";
import { runRecompute, type RecomputeResult } from "@/lib/analytics/recompute";
import { markRecomputeSucceeded } from "@/lib/analytics/recompute-queue";
import { materializeAll } from "@/lib/segments/service";
import { pushAllEnabled, type PushResult } from "@/lib/omnisend/push";
import { isWooConfigured, isOmnisendConfigured, isOmnisendWriteEnabled } from "@/lib/settings";
import { snapshotPredictions, resolveDuePredictions } from "@/lib/analytics/predictions/log";

export interface PipelineResult {
  sync: SyncResult | null;
  recompute: RecomputeResult;
  segments: { segments: number; members: number };
  push: { segments: number; results: PushResult[] } | null;
  /** Predictions logged and judged this run. Null when the step was skipped or
   * failed — never zeroes, which would read as "ran and found nothing". */
  predictions: { logged: number; resolved: number } | null;
  skipped: string[];
}

/**
 * The full refresh pipeline: sync → recompute → re-materialize segments →
 * push enabled segments. Steps are skipped (not failed) when their integration
 * isn't configured. Used by the manual trigger and the scheduler.
 */
/**
 * Time held back from the sync's budget for recompute + materialize.
 *
 * A full recompute of ~33k customers measured 12.5s, and materialize follows
 * it. 60s is comfortable headroom — and headroom is the whole point: the sync
 * overrunning its share is what stopped recompute running for a week.
 */
export const RECOMPUTE_RESERVE_MS = 60_000;

/**
 * The slice the sync is allowed, given the whole pipeline's budget.
 *
 * A named function rather than an inline expression because it is the guarantee,
 * not an implementation detail: the reserve is time the sync is never given, so
 * the rebuild behind it always has a turn. Two things it must get right, both of
 * which were live bugs in this codebase within the last fortnight —
 *
 *  - `undefined` must pass straight through. `Math.max(0, undefined - 60_000)`
 *    is NaN, and NaN compares false against every deadline check, which would
 *    silently convert "unbounded" into "no limit is ever reached" for manual
 *    runs and scripts. Same shape as `Number(null) === 0` becoming free
 *    delivery.
 *  - Zero must mean zero. A budget smaller than the reserve leaves the sync no
 *    time at all, and that is a real instruction — the sync's own steps read
 *    their budget with `!= null` precisely so a zero slice does the minimum and
 *    hands back a cursor, rather than being read as falsy and running unbounded.
 */
export function syncBudgetFor(budgetMs: number | undefined): number | undefined {
  return budgetMs == null ? undefined : Math.max(0, budgetMs - RECOMPUTE_RESERVE_MS);
}

export async function runPipeline(
  opts: {
    type?: "full" | "incremental";
    trigger?: "manual" | "scheduled";
    /** Wall-clock for the whole pipeline, when the caller runs under a kill
     * timer. The sync gets this MINUS the recompute reserve, so the derived
     * data always gets its turn. Omitted = unbounded (manual / scripts). */
    budgetMs?: number;
  } = {},
): Promise<PipelineResult> {
  const trigger = opts.trigger ?? "manual";
  const skipped: string[] = [];

  const type = opts.type ?? "incremental";
  let sync: SyncResult | null = null;
  if (await isWooConfigured()) {
    sync = await runSync({ type, trigger, budgetMs: syncBudgetFor(opts.budgetMs) });
    // A FULL refresh also re-pulls billing → customer_contact for the whole
    // window, so contact details/addresses populate for newly-imported history.
    // This is a second Woo pass (heavy), so it runs on full only — never on the
    // incremental cron tick.
    if (type === "full" && sync.status === "success") {
      await syncContacts();
    }
  } else {
    skipped.push("sync (WooCommerce not configured)");
  }

  // A failed (or lock-skipped) sync can leave orders half-written — the batch
  // deletes line items then re-inserts them with no transaction on neon-http.
  // Deriving metrics, segment membership and Omnisend tags from that state
  // would propagate the corruption until the next good run (up to a day on the
  // scheduled cadence). Yesterday's derived data is correct until then.
  if (sync && sync.status !== "success") {
    skipped.push(`recompute + segments + push (sync ${sync.status})`);
    return {
      sync,
      recompute: { runId: 0, status: "skipped", durationMs: 0, counts: {} },
      segments: { segments: 0, members: 0 },
      push: null,
      predictions: null,
      skipped,
    };
  }

  const { recompute, segments } = await recomputeAndMaterialize(trigger);

  // Write down what the freshly-rebuilt model now believes, and judge whatever
  // has come due. This lives here rather than in recomputeAndMaterialize on
  // purpose: that function is also called per-order by the ingest webhook, and
  // re-scanning customer_metrics on every order to insert rows that all conflict
  // would be pure load. A prediction is anchored to the order that produced it,
  // so logging it on the next pipeline run records exactly the same claim.
  //
  // Non-fatal, for the same reason markRecomputeSucceeded is: a good rebuild
  // must never be lost to its own bookkeeping. But the error is never swallowed
  // silently, and `predictions` stays null rather than reporting zeroes — a
  // step that failed and a step that found nothing must not look alike.
  let predictions: PipelineResult["predictions"] = null;
  if (recompute.status === "success") {
    try {
      const logged = await snapshotPredictions();
      const judged = await resolveDuePredictions();
      predictions = {
        logged: logged.reorder + logged.churn + logged.clv,
        resolved: judged.reorder + judged.churn + judged.clv,
      };
    } catch (err) {
      console.error("[pipeline] prediction log failed (rebuild itself was fine):", err);
      skipped.push("predictions (errored)");
    }
  } else {
    skipped.push(`predictions (recompute ${recompute.status})`);
  }

  let push: PipelineResult["push"] = null;
  if (!(await isOmnisendConfigured())) {
    skipped.push("push (Omnisend not configured)");
  } else if (!(await isOmnisendWriteEnabled())) {
    skipped.push("push (Omnisend write disabled)");
  } else {
    push = await pushAllEnabled(trigger);
  }

  return { sync, recompute, segments, push, predictions, skipped };
}

/**
 * Recompute analytics, then re-materialize segments from the fresh metrics.
 * Segment membership is derived from customer_metrics, so a successful recompute
 * must be followed by a re-materialize (the "Sync now" / "Recompute" buttons
 * used to skip it and leave segments pointing at stale keys/labels).
 *
 * BUT skip the re-materialize when recompute FAILED: runRecompute deletes
 * customer_metrics before rebuilding and (on the Neon HTTP driver) can't wrap
 * that in a transaction, so a mid-run failure leaves the table empty/partial.
 * Re-materializing off that would recompute every segment to near-empty and
 * wipe membership — turning a transient recompute error into data loss. Leaving
 * the old segment membership in place is correct until the next good recompute.
 */
export async function recomputeAndMaterialize(
  trigger: "manual" | "scheduled" = "manual",
  opts: { claimedAt?: Date } = {},
): Promise<{ recompute: RecomputeResult; segments: { segments: number; members: number } }> {
  // Stamped BEFORE the run so anything that arrives mid-recompute stays pending
  // and is picked up next tick, rather than being cleared by work that didn't
  // include it. A caller that already claimed a slot passes its claim time.
  const startedAt = opts.claimedAt ?? new Date();
  const recompute = await runRecompute({ trigger });
  // Only re-materialize after a SUCCESSFUL recompute. On "error" the metrics
  // table may be half-deleted; on "skipped" another instance is mid-recompute —
  // in both cases materializing off the transient state would wipe membership.
  if (recompute.status !== "success") {
    if (recompute.status === "error") {
      console.error("[pipeline] recompute failed — skipping segment re-materialize to avoid wiping membership:", recompute.error);
    }
    return { recompute, segments: { segments: 0, members: 0 } };
  }
  const segments = await materializeAll();
  // Record the success HERE, not in each caller.
  //
  // It used to be the caller's job, and of the three callers only two did it —
  // the two ingest routes and the 5-minute cron. `runPipeline`, which drives the
  // NIGHTLY rebuild and is the primary path, never did. So the main recompute
  // succeeded every night and left no trace of having succeeded, and the
  // watchdog that reads that trace saw nothing and reported healthy. Putting it
  // where the work finishes means a fourth caller cannot forget it.
  try {
    await markRecomputeSucceeded(startedAt);
  } catch (err) {
    // Never fail a good rebuild over its own bookkeeping — but never swallow it
    // either: an unrecorded success reads as staleness, which is the safe
    // direction, and this line is how someone finds out why.
    console.error("[pipeline] recompute succeeded but recording it failed:", err);
  }
  return { recompute, segments };
}
