/**
 * The sync lock, the push-write lock, and the two "is a sync running"
 * readers. Its own module so orders.ts (which takes the push lock) does not
 * have to import the runner that takes the sync lock — that would be a cycle.
 *
 * Split from the single 1,393-line sync.ts on its own section markers (ADR
 * 0025): the seams were already drawn, they just were not files.
 */
import { tryAcquireLock, isLockHeld } from "@/lib/db-lock";

let running = false;
/** runner.ts flips this around a run; nothing else may. */
export function setRunning(v: boolean): void {
  running = v;
}

export const WOO_SYNC_LOCK = "woo-sync";
// Longer than any real incremental sync, short enough to reclaim promptly after
// a crash. A FULL backfill runs far longer than this (100k+ orders → 30-90 min),
// so it must heartbeat (refreshLock) faster than the TTL or a concurrent cron
// incremental would reclaim the lapsed lock and run on half-imported data.
export const WOO_SYNC_LOCK_TTL_SECONDS = 10 * 60;
// Heartbeat comfortably inside the TTL so a slow window can't let the lock lapse.
export const WOO_SYNC_HEARTBEAT_MS = 2 * 60 * 1000;
// Push-path (upsertOrderById) lock acquisition: retry briefly (~1.5s) so a quick
// concurrent push serialises rather than getting dropped, then give up so a
// long-running full sync doesn't stall the webhook — the sync covers the order.
export const PUSH_WRITE_LOCK_TRIES = 15;
export const PUSH_WRITE_LOCK_RETRY_MS = 100;

/** Acquire WOO_SYNC_LOCK for a single push-path order write, retrying briefly.
 * Returns a token to release, or null if the lock stayed held (defer). */
export async function acquirePushWriteLock(): Promise<string | null> {
  for (let i = 0; i < PUSH_WRITE_LOCK_TRIES; i++) {
    const token = await tryAcquireLock(WOO_SYNC_LOCK, WOO_SYNC_LOCK_TTL_SECONDS);
    if (token) return token;
    await new Promise((r) => setTimeout(r, PUSH_WRITE_LOCK_RETRY_MS));
  }
  return null;
}

/** True while a sync holds the cross-instance lock — on ANY instance, unlike
 * the in-process `isSyncRunning()`. Recompute checks this so it never reads
 * orders mid delete/re-insert of their line items. */
export async function isWooSyncRunning(): Promise<boolean> {
  return isLockHeld(WOO_SYNC_LOCK, WOO_SYNC_LOCK_TTL_SECONDS);
}

/** True while a sync is in progress (used to avoid concurrent runs). */
export function isSyncRunning(): boolean {
  return running;
}

/** Pull WooCommerce data into the raw mirror tables. */
/** Below this there is no point starting a reconcile: it would abort mid-listing
 * having marked nothing, for the cost of the time it burned. */
/**
 * Share of the sync's budget the catalogue pull may take.
 *
 * A quarter: products are essential mirror work, not optional integrity work, so
 * this is not a cut — it is a ceiling that keeps the ORDER sync and the recompute
 * behind it from being starved by a bulk catalogue edit. Products are checkpointed
 * by `modified_after`, so whatever this leaves undone resumes next run.
 */
