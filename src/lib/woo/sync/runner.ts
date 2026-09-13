/**
 * The runner: budgets each phase, takes the lock, and drives the entities
 * in order. The one export the routes and the scheduler call.
 *
 * Split from the single 1,393-line sync.ts on its own section markers (ADR
 * 0025): the seams were already drawn, they just were not files.
 */
import { sql, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { wooOrders, syncRuns } from "@/db/schema";
import { tryAcquireLock, releaseLock, refreshLock, isLockHeld } from "@/lib/db-lock";
import { bustCache } from "@/lib/cache";

import { settleSentDrafts } from "@/lib/crm/order-draft-events";
import { syncCategories, syncProducts } from "./catalog";
import { syncCustomers } from "./customers";
import { WOO_SYNC_HEARTBEAT_MS, WOO_SYNC_LOCK, WOO_SYNC_LOCK_TTL_SECONDS, isSyncRunning, setRunning } from "./lock";
import { drainPushBacklog, syncOrders } from "./orders";
import { DELETED_RECONCILE_ENTITY, PAGE_COST_MS, fullReconcileDue, fullReconcileFits, markReconcileRun, reconcileDeletedOrders, reconcileDeletedOrdersFull, reconcileDue } from "./reconcile";
import { PER_PAGE, type SyncResult, type SyncType, bumpState, getCheckpoint, historyWindowStart } from "./shared";
export const PRODUCT_BUDGET_SHARE = 0.25;

export const MIN_RECONCILE_MS = 20_000;

export async function runSync(opts: {
  type: SyncType;
  trigger?: "manual" | "scheduled";
  /**
   * Wall-clock this sync may use, when it runs somewhere that kills it.
   *
   * ESSENTIAL work (categories, products, orders) always runs — those are what
   * the mirror is for. The budget bounds only the OPTIONAL integrity sweeps at
   * the tail, which are the steps that were consuming the whole cron and
   * leaving no time for recompute. Omitted = unbounded, which is right for the
   * off-platform scripts and wrong for anything serverless.
   */
  budgetMs?: number;
}): Promise<SyncResult> {
  if (isSyncRunning()) throw new Error("A sync is already running");
  setRunning(true);

  // Cross-instance guard: the in-memory `running` flag only prevents overlap
  // within one serverless instance. A DB lock stops two instances (e.g. a Woo
  // webhook on one, a manual "Sync" on another) pulling in parallel and doubling
  // Woo REST calls into rate-limit territory. A crashed holder is reclaimed after
  // the TTL. Callers already handle the "already running" throw.
  const lockToken = await tryAcquireLock(WOO_SYNC_LOCK, WOO_SYNC_LOCK_TTL_SECONDS);
  if (!lockToken) {
    setRunning(false);
    throw new Error("A sync is already running");
  }

  // Don't start mutating orders/line-items while recompute is reading them
  // (symmetric to recompute's isWooSyncRunning guard). Checked by lock key to
  // avoid a circular import with recompute.ts. Skip cleanly — the next tick
  // catches up. ("recompute"/900s mirror recompute.ts's RECOMPUTE_LOCK.)
  if (await isLockHeld("recompute", 900)) {
    setRunning(false);
    await releaseLock(WOO_SYNC_LOCK, lockToken);
    throw new Error("A recompute is running — sync deferred");
  }

  // Heartbeat: a full backfill runs longer than the lock TTL, so refresh it on a
  // timer (faster than the TTL) or a concurrent cron incremental would reclaim
  // the lapsed lock and run on half-imported data. `unref` so this timer never
  // keeps the process alive on its own.
  const heartbeat = setInterval(() => {
    void refreshLock(WOO_SYNC_LOCK, lockToken, WOO_SYNC_LOCK_TTL_SECONDS);
  }, WOO_SYNC_HEARTBEAT_MS);
  (heartbeat as { unref?: () => void }).unref?.();

  const started = Date.now();
  const entities: SyncResult["entities"] = {};
  // Create the run (and get the client) INSIDE the try so a failure here still reaches
  // the finally that releases the lock — otherwise a throw from getDb()/the insert would
  // strand the woo-sync lock for its full TTL (~30 min), refusing every sync. Mirrors the
  // same fix in recompute.ts. The catch guards `db`/`run` since they may be unset.
  let db: Awaited<ReturnType<typeof getDb>> | undefined;
  let run: { id: number } | undefined;

  // Wall clock for the budget above. Started here rather than at function entry
  // so lock acquisition doesn't count against the sweeps' slice.
  const syncStartedAt = Date.now();

  try {
    db = await getDb();
    [run] = await db
      .insert(syncRuns)
      .values({ type: opts.type, status: "running", trigger: opts.trigger ?? "manual" })
      .returning();
    const incremental = opts.type === "incremental";

    const categories = await syncCategories(db);
    entities.categories = categories;
    await bumpState(db, "categories", null, categories.upserted);

    // A slice of whatever the sync itself was given, so the catalogue pull can
    // never eat the order sync behind it. Unbudgeted callers (manual, scripts)
    // pass undefined straight through and run to completion.
    const products = await syncProducts(
      db,
      incremental ? await getCheckpoint(db, "products") : undefined,
      opts.budgetMs == null ? undefined : Math.max(0, opts.budgetMs * PRODUCT_BUDGET_SHARE),
    );
    entities.products = { fetched: products.fetched, upserted: products.upserted, pages: products.pages };
    await bumpState(db, "products", products.maxMod, products.upserted);

    // The customers endpoint can't be date-filtered server-side, so an incremental
    // run would re-pull the ENTIRE customer base every tick (API hammering / 429s).
    // Sync customers on full runs only; order syncs keep customer email/name fresh
    // in between.
    if (!incremental) {
      const customers = await syncCustomers(db);
      entities.customers = { fetched: customers.fetched, upserted: customers.upserted, pages: customers.pages };
      await bumpState(db, "customers", customers.maxMod, customers.upserted);
    }

    let orderOpts: Parameters<typeof syncOrders>[1];
    if (incremental) {
      const checkpoint = await getCheckpoint(db, "orders");
      // A missing checkpoint row used to fall through to the FULL 2015→now
      // backfill, ignoring the configured history window — platform-killed at
      // 300 s, watermark never advanced, and the identical unbounded pull
      // repeated every tick (egress livelock — audit W4). Bound it to the
      // history window like the full sync, and checkpoint per page (audit W5).
      // `db` is `DB | undefined` in runSync's outer scope (assigned in the try);
      // capture the narrowed reference for the closure.
      const dbRef = db;
      orderOpts = checkpoint
        ? {
            modifiedAfter: checkpoint,
            onProgress: async (s) => {
              await bumpState(dbRef, "orders", s.maxMod, 0);
            },
          }
        : { after: await historyWindowStart() };
    } else {
      orderOpts = { after: await historyWindowStart() };
    }
    const orders = await syncOrders(db, orderOpts);
    entities.orders = { fetched: orders.fetched, upserted: orders.upserted, pages: orders.pages };
    await bumpState(db, "orders", orders.maxMod, orders.upserted);

    // Isolated: a reconcile failure must not fail the sync (which would now also
    // skip recompute/segments/push for the day).
    //
    // ONCE A DAY, watermarked — not once per incremental. Incrementals are not
    // the daily tick this code was written for: /api/ingest/woo runs one on every
    // plugin ping (order/product change + a 15-minute WP-cron), debounced only
    // 2 minutes and only per serverless instance. This pass re-lists ~90 days of
    // orders from the store, page by page, while holding WOO_SYNC_LOCK — so at
    // ping cadence it was thousands of redundant Woo GETs a day, and, far worse,
    // it held the write lock through most of the trading day. Every order push
    // arriving during a hold defers to the backlog and skips its instant
    // per-customer metric refresh, which is exactly the "Customer 360 money goes
    // stale for minutes at a time" symptom.
    // Everything from here is OPTIONAL integrity work, and it is bounded by
    // whatever time is left. The essential mirror above has already run.
    //
    // This ordering was the incident of 2026-08-01→07: the two sweeps below
    // consumed the cron's whole 300s, the platform killed the function
    // mid-listing, so `runSync` never returned, `runPipeline` never reached
    // recompute, and every customer metric froze for a week while orders kept
    // landing. A customer who ordered on the 4th still read "overdue" on the
    // 7th. Optional work must never be able to starve the essential work.
    // "No budget" means UNBOUNDED, which is right for the off-platform scripts
    // and wrong for anything serverless — and two serverless routes omit it
    // (/api/ingest/woo and /api/sync, both maxDuration 300 under waitUntil).
    //
    // Infinity there disables the two guards that exist to prevent exactly the
    // outage described above: fullReconcileFits() trivially "fits" any store, so
    // the skip-and-warn branch never fires, and reconcileDeletedOrdersFull's
    // `budgetMs ?? 120_000` is bypassed (Infinity is not nullish), so its abort
    // check can never trigger. On this store the full sweep is ~220s and the
    // 90-day reconcile ~210s; both becoming due on the same tick guarantees the
    // platform kills the function mid-listing. The `finally` never runs, so
    // WOO_SYNC_LOCK stays held for its full TTL, sync_runs is stuck 'running',
    // and the push backlog stops draining until it lapses.
    //
    // So: unbounded only where unbounded is safe. On the platform, an absent
    // budget falls back to a finite default rather than to Infinity.
    const reconcileLeft = () => {
      if (opts.budgetMs != null) return opts.budgetMs - (Date.now() - syncStartedAt);
      // No caller budget and no request time limit on this host: the reconcile
      // may take as long as it needs. A caller that wants a bound passes one.
      return Number.POSITIVE_INFINITY;
    };

    if (incremental && (await reconcileDue(db, DELETED_RECONCILE_ENTITY, 20 * 3_600_000))) {
      const slice = reconcileLeft();
      if (slice < MIN_RECONCILE_MS) {
        console.warn(`[woo] deleted-order reconcile: only ${Math.round(slice)}ms left — skipped, retrying next tick`);
      } else {
        try {
          const rec = await reconcileDeletedOrders(db, { budgetMs: slice });
          entities.reconcile = { fetched: rec.scanned, upserted: rec.marked, pages: rec.pages };
          // Watermark only a COMPLETED pass. An aborted one marked nothing, so
          // treating it as done would skip the check for a day on no evidence.
          if (!rec.aborted) await markReconcileRun(db, DELETED_RECONCILE_ENTITY);
        } catch (err) {
          // Deliberately do NOT watermark on failure — a failed pass must retry on
          // the next tick rather than wait another day.
          console.error("[woo] deleted-order reconcile failed (sync unaffected):", err);
        }
      }
    }
    if (incremental) {
      // Weekly FULL sweep: catches orders trashed >90d after creation, which the
      // windowed daily pass above can never see. Isolated for the same reason.
      try {
        if (await fullReconcileDue(db)) {
          const slice = reconcileLeft();
          const [{ n: orderCount }] = await db.select({ n: sql<number>`count(*)::int` }).from(wooOrders);
          if (!fullReconcileFits(orderCount, slice)) {
            // Say it, every time, rather than starting a sweep that cannot end.
            // Silence here is what let this run for a week looking like nothing
            // was wrong.
            console.warn(
              `[woo] full order reconcile: ${orderCount} orders need ~${Math.ceil(orderCount / PER_PAGE) * PAGE_COST_MS}ms ` +
                `and only ${Math.round(slice)}ms remain — skipped. Run it off-platform: pnpm reconcile:full`,
            );
          } else {
            const full = await reconcileDeletedOrdersFull(db, { budgetMs: slice });
            entities.reconcileFull = { fetched: full.scanned, upserted: full.marked, pages: full.pages };
          }
        }
      } catch (err) {
        console.error("[woo] full order reconcile failed (sync unaffected):", err);
      }
    }

    // Safety net for the push path: a plugin push is fire-and-forget, so a missed
    // one would leave a paid order's draft stranded at 'sent' — and its owner
    // never told the customer paid. The mirror is fresh at this point, so settle
    // anything outstanding. Isolated: a notification must never fail a sync.
    try {
      const settled = await settleSentDrafts();
      if (settled) console.info(`[woo] settled ${settled} CRM draft(s) against their store orders`);
    } catch (err) {
      console.error("[woo] draft settle failed (sync unaffected):", err);
    }

    const durationMs = Date.now() - started;
    await db
      .update(syncRuns)
      .set({ status: "success", finishedAt: new Date(), durationMs, stats: entities })
      .where(eq(syncRuns.id, run.id));

    return { runId: run.id, type: opts.type, status: "success", durationMs, entities };
  } catch (err) {
    const durationMs = Date.now() - started;
    const message = err instanceof Error ? err.message : String(err);
    // db/run may be unset if getDb() or the run-insert itself threw.
    if (db && run) {
      await db
        .update(syncRuns)
        .set({ status: "error", finishedAt: new Date(), durationMs, stats: entities, error: message })
        .where(eq(syncRuns.id, run.id));
    }
    return { runId: run?.id ?? -1, type: opts.type, status: "error", durationMs, entities, error: message };
  } finally {
    setRunning(false);
    clearInterval(heartbeat);
    await releaseLock(WOO_SYNC_LOCK, lockToken);
    // Bust read-through caches on success AND failure: pages of rows are
    // upserted before an error, so a failed run has usually still changed the
    // data the dashboard/analytics/company/orders caches were built from
    // (audit C8). `run` set = the sync actually started.
    if (run) await bustCache("pulse", "analytics", "company", "orders");
    // The lock is free — replay order pushes deferred while we held it. LAST and
    // time-boxed: it makes network calls per id, so an unbounded drain here would
    // eat the cron's remaining budget (starving every later step) and, before the
    // cache bust above, could be killed mid-way and leave stale dashboards.
    // Whatever doesn't fit stays queued for the next sync — the documented contract.
    if (run) await drainPushBacklog({ budgetMs: 30_000 }).catch(() => 0);
  }
}

