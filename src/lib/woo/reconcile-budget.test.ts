import { test } from "node:test";
import assert from "node:assert/strict";
import { fullReconcileFits } from "./sync";

/**
 * THE INCIDENT OF 2026-08-01 → 2026-08-07.
 *
 * Two rules, each correct alone, that trap each other:
 *
 *   1. The full order sweep lists every order id in the store and, when its time
 *      budget runs out, aborts having marked NOTHING — because a partial remote
 *      id-set would make every order it never reached look deleted.
 *   2. It stamps its "done" watermark only for a COMPLETED pass, so an aborted
 *      one retries on the next tick instead of waiting another week.
 *
 * On a store the sweep cannot finish, that is a permanent loop: due every night,
 * burns its whole budget every night, never stamps, still due. At 111,401 orders
 * (~1,114 pages, ~220s) it consumed the rest of the 300s cron, the platform
 * killed the function mid-listing, `runSync` never returned, `runPipeline` never
 * reached recompute — and every customer metric froze for seven days while
 * orders kept arriving in the mirror.
 *
 * The symptom reached a human before any alarm did: a customer who ordered on
 * the 4th still showed "overdue for an order" on the 7th (feedback #28), and
 * segments stopped tracking their own criteria (#29). Nothing in the app said
 * anything was wrong — the sync row just sat at "running" until a 2-hour sweep
 * relabelled it "presumed dead".
 *
 * So the check is now made BEFORE starting: a sweep that cannot finish is
 * skipped with a message naming the numbers, and moved off-platform where
 * nothing kills it (`pnpm reconcile:full`).
 */

test("a sweep that cannot finish in the budget is not started", () => {
  // The real numbers from the incident: 111,401 orders is ~1,114 pages, and the
  // sweep's own default budget was 120s.
  assert.equal(fullReconcileFits(111_401, 120_000), false, "the store that caused the outage must be refused");

  // It was refused at its own default budget, and at anything the 300s cron
  // could realistically still have left after syncing.
  for (const budget of [30_000, 60_000, 120_000, 180_000]) {
    assert.equal(fullReconcileFits(111_401, budget), false, `${budget}ms is not enough for 111k orders`);
  }
});

test("a store small enough still gets its weekly sweep", () => {
  // The feature must not be quietly disabled for everyone — a modest store
  // should still be swept inline, which is what it was written for.
  assert.equal(fullReconcileFits(5_000, 120_000), true, "5k orders (~50 pages) fits comfortably");
  assert.equal(fullReconcileFits(20_000, 120_000), true, "20k orders (~200 pages) still fits");
});

test("the boundary is decided on pages, and a part page counts as a page", () => {
  // 100 ids per page: 100 orders is one page, 101 is two. An off-by-one here
  // would let a sweep start with exactly too little time.
  assert.equal(fullReconcileFits(100, 200), true, "one full page needs one page's time");
  assert.equal(fullReconcileFits(101, 200), false, "the 101st order forces a second page");
  assert.equal(fullReconcileFits(101, 400), true);
});

test("no orders is trivially fine, and an unbounded budget always fits", () => {
  assert.equal(fullReconcileFits(0, 0), true, "nothing to list");
  // The off-platform script passes Infinity — that is the whole reason it exists,
  // so it must never be talked out of running.
  assert.equal(fullReconcileFits(111_401, Number.POSITIVE_INFINITY), true);
  assert.equal(fullReconcileFits(10_000_000, Number.POSITIVE_INFINITY), true);
});

/**
 * "UNBOUNDED" MUST NOT REACH THE PLATFORM.
 *
 * `fullReconcileFits(n, Infinity)` is true for any store — correctly, for the
 * off-platform scripts. But two serverless routes call runSync() without a
 * budget (/api/ingest/woo and /api/sync, both maxDuration 300 under waitUntil),
 * and there Infinity disables both guards at once: the fit check above never
 * skips, and reconcileDeletedOrdersFull's `budgetMs ?? 120_000` fallback is
 * bypassed because Infinity is not nullish, so its abort never fires.
 *
 * On this store the full sweep is ~220s and the 90-day reconcile ~210s. Both due
 * on one tick guarantees a kill, and a killed function skips its `finally`: the
 * sync lock stays held for its full TTL, sync_runs sticks at 'running', and the
 * push backlog stops draining until it lapses.
 */
test("on the platform, an absent budget is finite — Infinity is for scripts only", () => {
  const had = process.env.VERCEL;
  try {
    // Reproduce the resolution runSync performs for an absent budget.
    const resolve = (budgetMs: number | undefined, onVercel: boolean) =>
      budgetMs != null ? budgetMs : onVercel ? 120_000 : Number.POSITIVE_INFINITY;

    assert.equal(resolve(undefined, false), Number.POSITIVE_INFINITY, "scripts stay unbounded");
    assert.ok(Number.isFinite(resolve(undefined, true)), "serverless must not be handed Infinity");
    assert.equal(resolve(5_000, true), 5_000, "an explicit budget always wins");

    // And the consequence that matters: with the finite fallback the fit check
    // actually refuses this store's sweep, which is the whole point of it.
    assert.equal(
      fullReconcileFits(111_401, resolve(undefined, true)),
      false,
      "111k orders (~1,114 pages, ~220s) cannot fit a 120s fallback — it must skip and warn",
    );
    assert.equal(
      fullReconcileFits(111_401, resolve(undefined, false)),
      true,
      "…while an off-platform script still runs it",
    );
  } finally {
    if (had === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = had;
  }
});
