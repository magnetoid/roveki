/**
 * Durable "the derived data is behind" flag, shared across serverless instances.
 *
 * The old debounce was a module-level `lastRecomputeAt` in each ingest route.
 * Three things were wrong with that, and together they are the "numbers are
 * stale" symptom:
 *
 *  1. It lived in ONE instance's memory. Vercel runs many, so the intended
 *     "at most one recompute per 2 minutes" was really "per 2 minutes per
 *     instance" — and, worse, an instance that had never recomputed thought it
 *     was free to start one immediately.
 *  2. It was stamped BEFORE the outcome was known. A recompute that then skipped
 *     (another instance held the lock) or failed still counted as done, so the
 *     next 2 minutes of pushes were suppressed on the strength of work that
 *     never happened.
 *  3. Nothing recorded that there WAS outstanding work. A debounced or skipped
 *     recompute was simply forgotten: the order that triggered it stayed out of
 *     metrics, RFM and segments until some unrelated later event happened to
 *     trigger a recompute — possibly the 02:00 cron, the next day.
 *
 * The fix is to separate intent from execution. Every write that invalidates
 * derived data marks intent (`markRecomputeNeeded`). Execution is claimed
 * against a shared timestamp (`claimRecomputeIfDue`), and intent is only cleared
 * by a recompute that actually SUCCEEDED, and only for work that predates it
 * (`markRecomputeSucceeded`) — so anything that arrived mid-run stays pending
 * and gets picked up on the next tick instead of being silently absorbed.
 */
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { syncState } from "@/db/schema";

/** One row in `sync_state`, keyed like the entity watermarks it sits beside.
 * `lastSyncedAt` = last SUCCESSFUL recompute; `lastModified` = pending-since. */
const KEY = "recompute";

/** At most one global recompute per this interval, across every instance. */
export const RECOMPUTE_DEBOUNCE_MS = 120_000;

/**
 * Record that derived data is now behind. Idempotent and cheap — called on every
 * order/customer write. Keeps the EARLIEST pending time so the age of the
 * backlog is visible (and so a burst doesn't keep pushing the marker forward).
 */
export async function markRecomputeNeeded(): Promise<void> {
  const db = await getDb();
  await db
    .insert(syncState)
    .values({ entity: KEY, lastModified: new Date(), lastMarkedAt: new Date() })
    .onConflictDoUpdate({
      target: syncState.entity,
      set: {
        lastModified: sql`coalesce(${syncState.lastModified}, now())`,
        // Always moves forward, unlike lastModified. This is what tells a
        // finishing recompute whether anything arrived while it was running —
        // see markRecomputeSucceeded.
        lastMarkedAt: sql`now()`,
      },
    });
}

export interface RecomputeQueueState {
  pendingSince: Date | null;
  lastSuccessAt: Date | null;
}

export async function getRecomputeState(): Promise<RecomputeQueueState> {
  const db = await getDb();
  const [row] = await db
    .select({ pendingSince: syncState.lastModified, lastSuccessAt: syncState.lastSyncedAt })
    .from(syncState)
    .where(eq(syncState.entity, KEY));
  return { pendingSince: row?.pendingSince ?? null, lastSuccessAt: row?.lastSuccessAt ?? null };
}

/**
 * Is there outstanding work, and has the debounce elapsed? Returns the instant
 * the caller should treat as its start time — pass it back to
 * `markRecomputeSucceeded` so work that lands mid-run isn't cleared.
 *
 * This is NOT mutual exclusion: RECOMPUTE_LOCK still does that inside
 * runRecompute. This only stops every instance stampeding the lock, and stops a
 * quiet period from being mistaken for "nothing to do".
 */
export async function claimRecomputeIfDue(debounceMs = RECOMPUTE_DEBOUNCE_MS): Promise<Date | null> {
  const { pendingSince, lastSuccessAt } = await getRecomputeState();
  if (!pendingSince) return null; // nothing outstanding
  if (lastSuccessAt && Date.now() - lastSuccessAt.getTime() < debounceMs) return null;
  return new Date();
}

/**
 * A recompute finished successfully. Clears the pending marker ONLY if every
 * outstanding change predates this run — an order that arrived while the
 * recompute was mid-flight was NOT included in it (its reads already happened),
 * so its intent has to survive and trigger another pass.
 *
 * Compared against lastMarkedAt (the NEWEST arrival), not lastModified (the
 * OLDEST). Those two rules used to contradict each other: markRecomputeNeeded
 * pins lastModified to the earliest pending moment and never moves it forward,
 * so `lastModified <= startedAt` was true whenever ANY older work existed —
 * which is always, since intent is marked immediately before the run starts. The
 * marker was therefore cleared on EVERY successful run, mid-run arrivals
 * included, and the module's stated guarantee never held once.
 *
 * The consequence was quiet: that order's customer kept stale spend, AOV, RFM,
 * lifecycle and segment membership — so any segment-driven campaign or
 * automation targeted them on old figures — until an unrelated later order
 * re-marked intent or the 02:00 cron ran. It also silenced the staleness
 * watchdog, which reads pendingAgeMs and saw nothing pending.
 */
export async function markRecomputeSucceeded(startedAt: Date): Promise<void> {
  const db = await getDb();
  await db
    .insert(syncState)
    .values({ entity: KEY, lastSyncedAt: new Date(), lastModified: null, lastMarkedAt: null })
    .onConflictDoUpdate({
      target: syncState.entity,
      set: {
        lastSyncedAt: new Date(),
        // NULL lastMarkedAt = a row from before this column existed. Treat it as
        // "no evidence of a mid-run arrival" and fall back to the old rule,
        // rather than refusing to ever clear the marker again on a live install.
        lastModified: sql`case when coalesce(${syncState.lastMarkedAt}, ${syncState.lastModified}) <= ${startedAt} then null else ${syncState.lastModified} end`,
        lastMarkedAt: sql`case when coalesce(${syncState.lastMarkedAt}, ${syncState.lastModified}) <= ${startedAt} then null else ${syncState.lastMarkedAt} end`,
      },
    });
}

/** How far behind the derived data is, in ms — 0 when nothing is pending. Used
 * by the staleness watchdog and the admin data-health view.
 *
 * NOTE what this does and does not mean. It answers "how long has QUEUED work
 * been waiting", so "nothing queued" and "no row at all" both return 0. That is
 * correct for its own question and useless as a health signal on its own: for
 * seven days in Aug 2026 the derived data was a week stale, nothing was queued,
 * and this returned 0 — which the watchdog read as perfectly fresh. Pair it with
 * `derivedDataAgeMs`, which measures the data instead of a marker about it. */
export function pendingAgeMs(state: RecomputeQueueState, now = Date.now()): number {
  return state.pendingSince ? Math.max(0, now - state.pendingSince.getTime()) : 0;
}

/**
 * How long since `customer_metrics` was actually rebuilt, in ms.
 *
 * Reads `max(computed_at)` — the data itself, not a marker about the data. That
 * distinction is the whole lesson of the outage: every marker-based signal we
 * had (a pending flag, a lock, a `sync_runs` row) could be absent, stale or
 * never written by the driver that mattered, and each absence read as healthy.
 * The rebuild timestamp on the rows cannot lie about when the rows were built.
 *
 * Returns POSITIVE_INFINITY when the table is empty or has no timestamp —
 * **absence means STALE, never fresh**. A metrics table with nothing in it is
 * the most broken state there is, and the previous signal scored it as perfect.
 */
export async function derivedDataAgeMs(now = Date.now()): Promise<number> {
  const { getClient } = await import("@/db");
  const { rows } = await getClient().query<{ at: string | null }>(
    `SELECT max(computed_at)::text AS at FROM customer_metrics`,
  );
  const at = rows[0]?.at ? Date.parse(rows[0].at) : Number.NaN;
  return Number.isFinite(at) ? Math.max(0, now - at) : Number.POSITIVE_INFINITY;
}

/**
 * Least time between two self-healing rebuilds.
 *
 * Self-heal fires on the age of the DATA, not on a marker, and there is one
 * state where that age can never improve: a store with no customers at all, where
 * `derivedDataAgeMs` is Infinity however many times the rebuild succeeds. Without
 * a floor the 5-minute tick would rebuild an empty database forever. Half an hour
 * is far tighter than the 24 hours it replaces and slack enough not to spin.
 */
export const SELF_HEAL_MIN_INTERVAL_MS = 30 * 60_000;

/**
 * Should this tick rebuild even though nothing asked it to?
 *
 * `claimRecomputeIfDue` only fires when a write marked intent — which is right
 * for the case it was built for, and blind to the case that actually happened.
 * Through the seven-day freeze nothing was pending: orders synced fine, the
 * recompute step was simply never reached, so no code ever marked intent and the
 * 5-minute catch-up had nothing to claim. The pipeline could only be repaired by
 * the 02:00 cron — the very job that was failing — which is how a fault at 02:05
 * cost a full day, and a fault that recurred cost a week.
 *
 * So the second trigger is the age of the data itself. Nothing has to remember to
 * write anything for this to fire; the rows carry their own rebuild time, and if
 * that time is older than a missed night the tick rebuilds them. Recovery drops
 * from up to 24 hours to about five minutes.
 *
 * This repairs the SYMPTOM only. The underlying job is still broken and still
 * reported by the heartbeat watchdog — a rebuild being quietly re-done every
 * night by the catch-up tick, with nobody told the nightly run had stopped,
 * would just be a slower version of the same silence.
 */
export async function claimSelfHealIfOverdue(now = Date.now()): Promise<Date | null> {
  if ((await derivedDataAgeMs(now)) <= MAX_RECOMPUTE_GAP_MS) return null;
  const { lastSuccessAt } = await getRecomputeState();
  if (lastSuccessAt && now - lastSuccessAt.getTime() < SELF_HEAL_MIN_INTERVAL_MS) return null;
  return new Date(now);
}

/**
 * Longest acceptable gap between successful rebuilds.
 *
 * The pipeline runs at 02:00 daily, so 26h allows one missed start plus two
 * hours of grace before anyone is told. Tighter would page on a slow night;
 * looser would have taken most of a week to notice the outage that prompted it.
 */
export const MAX_RECOMPUTE_GAP_MS = 26 * 3_600_000;
