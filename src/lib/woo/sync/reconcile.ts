/**
 * Reconciling deletions: the rolling 90-day check and the weekly full
 * pass, plus reviving orders that came back.
 *
 * Split from the single 1,393-line sync.ts on its own section markers (ADR
 * 0025): the seams were already drawn, they just were not files.
 */
import { eq, and, gte, ne, inArray } from "drizzle-orm";
import { getDb, type DB } from "@/db";
import { wooOrders, syncState } from "@/db/schema";
import { wooGet, type WooOrderRaw } from "../client";

import { ORDER_PARAMS, type OrderStats, processOrderBatch } from "./orders";
import { LOOKBACK_MS, PER_PAGE, bumpState, paginate } from "./shared";
export const RECONCILE_DAYS = 90;

/** Watermark row for the windowed deleted-order pass (see the call site for why
 * it must not run on every incremental). */
export const DELETED_RECONCILE_ENTITY = "orders_reconcile";

/** Has this reconcile pass gone long enough without running? Watermarks live in
 * `sync_state` alongside the entity high-water marks, so the cadence is shared
 * across serverless instances rather than per-instance memory. */
export async function reconcileDue(db: DB, entity: string, everyMs: number): Promise<boolean> {
  const [row] = await db.select({ at: syncState.lastSyncedAt }).from(syncState).where(eq(syncState.entity, entity));
  return !row?.at || Date.now() - row.at.getTime() >= everyMs;
}

export async function markReconcileRun(db: DB, entity: string): Promise<void> {
  const now = new Date();
  await db
    .insert(syncState)
    .values({ entity, lastSyncedAt: now })
    .onConflictDoUpdate({ target: syncState.entity, set: { lastSyncedAt: now } });
}

/**
 * Mark locally-mirrored orders the store no longer reports. Trashed and
 * permanently-deleted orders simply VANISH from the REST API (`status=any`
 * excludes trash), so without this they stayed 'completed' here forever —
 * counted in spend, RFM, cohorts and reorder predictions. GET-only (charter):
 * we list remote ids for the window and flag local rows that are missing as
 * status='deleted_remote', which every paid-status filter already excludes.
 * If the order is ever restored, untrashing bumps date_modified and the next
 * incremental sync rewrites the real status.
 */
export async function reconcileDeletedOrders(
  db: DB,
  opts: { budgetMs?: number } = {},
): Promise<{ scanned: number; marked: number; pages: number; aborted?: boolean }> {
  const since = new Date(Date.now() - RECONCILE_DAYS * 86_400_000);
  // Time budget, for the same reason the full sweep below has one: this lists 90
  // days of orders one page per round trip inside a function the platform kills
  // at 300s. On a busy store that is minutes — it was measured at ~3.5 of them —
  // and every second it takes is a second recompute does not get.
  //
  // Aborting must mark NOTHING. A partial remote id-set makes every order it
  // never reached look deleted, which would strip live revenue from spend, RFM
  // and cohorts. Returning empty and retrying tomorrow is the only safe stop.
  const deadline = Date.now() + (opts.budgetMs ?? 120_000);
  // Pad the REMOTE listing window wider than the local set. WooCommerce shifts
  // date filters by the store's TZ offset even with dates_are_gmt=true (up to
  // +1h in BST — the same quirk LOOKBACK_MS handles for incrementals), so an
  // unpadded remote `after: since` silently EXCLUDES orders in the ~1h band that
  // ARE in the local `>= since` set — flagging active orders 'deleted_remote'
  // and dropping their revenue from every paid-status query forever, recurring
  // daily for a fresh slice of ~90-day-old orders (audit 2026-07-24 #1). A wider
  // remote set can only remove false positives: a genuinely-deleted order is
  // absent from remote regardless of the window, so it is still caught.
  const remoteAfter = new Date(since.getTime() - LOOKBACK_MS);
  const remote = new Set<number>();
  let pages = 0;
  for await (const batch of paginate<{ id: number }>("orders", {
    status: "any",
    dates_are_gmt: true,
    after: remoteAfter.toISOString(),
    _fields: "id",
  })) {
    pages += 1;
    for (const r of batch) remote.add(r.id);
    if (Date.now() >= deadline) {
      console.warn(`[woo] deleted-order reconcile: budget spent after ${pages} page(s) — marking nothing, retrying next tick`);
      return { scanned: 0, marked: 0, pages, aborted: true };
    }
  }

  const local = await db
    .select({ id: wooOrders.id })
    .from(wooOrders)
    .where(and(gte(wooOrders.dateCreated, since), ne(wooOrders.status, "deleted_remote")));

  return { ...(await markMissingOrders(db, remote, local, `the last ${RECONCILE_DAYS}d`)), pages };
}

/** Split an array into fixed-size chunks (for `include=` batches). */
export function chunk<T>(xs: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

/**
 * Ask the store directly whether these specific orders exist, returning the ids
 * that genuinely don't. Throws if the check itself fails — the caller must then
 * mark NOTHING, because "we couldn't ask" is not "it's gone".
 */
export async function confirmMissing(ids: number[]): Promise<number[]> {
  const gone: number[] = [];
  for (const ids100 of chunk(ids, 100)) {
    const page = await wooGet<{ id: number }>("orders", {
      status: "any",
      include: ids100.join(","),
      per_page: 100,
      _fields: "id",
    });
    const found = new Set((page.data ?? []).map((r) => r.id));
    for (const id of ids100) if (!found.has(id)) gone.push(id);
  }
  return gone;
}

/**
 * Shared tail of both reconciles: diff local against the remote id set and mark
 * the vanished ones, refusing when the remote listing is implausibly empty (a
 * filtering/permissions hiccup must not flag a whole window as deleted).
 *
 * Every candidate is then RE-VERIFIED with a targeted `include=` lookup before it
 * is marked. The listing is paged by offset, so a concurrent change in the store
 * (an admin trashing a spam order while we page) shifts every later row back one
 * slot and silently skips whichever order straddled the boundary. That order
 * would be marked `deleted_remote` — and since nothing ever unmarks and a
 * untouched order's date_modified never bumps, its revenue would leave every
 * paid-status query permanently. Marking is cheap to get wrong and expensive to
 * discover, so it costs one extra request to be sure.
 */
export async function markMissingOrders(
  db: DB,
  remote: Set<number>,
  local: { id: number }[],
  windowLabel: string,
): Promise<{ scanned: number; marked: number }> {
  if (remote.size === 0 && local.length > 0) {
    console.warn(`[woo] reconcile: remote returned 0 orders for ${windowLabel} but ${local.length} exist locally — skipping`);
    return { scanned: local.length, marked: 0 };
  }
  const candidates = local.filter((o) => !remote.has(o.id)).map((o) => o.id);
  if (!candidates.length) return { scanned: local.length, marked: 0 };

  let missing: number[];
  try {
    missing = await confirmMissing(candidates);
  } catch (err) {
    console.warn(
      `[woo] reconcile: couldn't verify ${candidates.length} candidate(s) against the store — marking nothing`,
      err instanceof Error ? err.message : err,
    );
    return { scanned: local.length, marked: 0 };
  }
  if (missing.length < candidates.length) {
    console.warn(
      `[woo] reconcile: ${candidates.length - missing.length} candidate(s) were still in the store (listing raced a store change) — not marked`,
    );
  }
  if (missing.length) {
    await db.update(wooOrders).set({ status: "deleted_remote", syncedAt: new Date() }).where(inArray(wooOrders.id, missing));
    console.warn(`[woo] reconcile: ${missing.length} order(s) no longer in the store (trashed/deleted) → marked deleted_remote`);
  }
  return { scanned: local.length, marked: missing.length };
}

/**
 * Mark ONE order as gone from the store, on the plugin's say-so plus our own check.
 *
 * The plugin now pushes `order.deleted` when an order is trashed or deleted.
 * Before that, nothing told us: the order sat in the mirror at its last known
 * status and kept counting toward revenue until a reconcile happened to notice,
 * which is up to a day for a recent order and up to a week for an older one.
 *
 * Deliberately NOT trusting the event on its own — same rule as `confirmMissing`.
 * The caller pulls the authoritative record first and only reaches here when the
 * store returned nothing, so a spoofed or mistimed event cannot delete real
 * revenue. Idempotent, and it will not resurrect a row: `revivePresentOrders`
 * unmarks anything that turns out to still be there.
 */
export async function markOrderDeletedRemote(id: number): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .update(wooOrders)
    .set({ status: "deleted_remote", syncedAt: new Date() })
    .where(and(eq(wooOrders.id, id), ne(wooOrders.status, "deleted_remote")))
    .returning({ id: wooOrders.id });
  if (rows.length) {
    console.warn(`[woo] order ${id} reported deleted by the store and confirmed absent → marked deleted_remote`);
  }
  return rows.length > 0;
}

/* ---- weekly FULL reconcile (no creation window) ---- */

export const FULL_RECONCILE_ENTITY = "reconcile_full";
export const FULL_RECONCILE_INTERVAL_MS = 7 * 24 * 3600_000;

/** True when the weekly full reconcile hasn't run in the last 7 days. */
export async function fullReconcileDue(db: DB): Promise<boolean> {
  const [row] = await db.select().from(syncState).where(eq(syncState.entity, FULL_RECONCILE_ENTITY));
  const last = row?.lastSyncedAt ? new Date(row.lastSyncedAt).getTime() : 0;
  return Date.now() - last > FULL_RECONCILE_INTERVAL_MS;
}

/** Rough wall-clock cost of one listing page, from observed cron timings. Used
 * only to decide whether a sweep can finish — never to pace one. */
export const PAGE_COST_MS = 200;

/**
 * Can a full sweep of `orderCount` orders finish inside `budgetMs`?
 *
 * THE BUG THIS EXISTS FOR. The sweep lists every order id in the store, aborts
 * when its budget runs out, and — correctly — only stamps its "done" watermark
 * on a COMPLETED pass, so a partial run retries rather than skipping a week. On
 * a store it can never finish, those two rules combine into a trap: it is due
 * every night, burns its whole budget every night, never stamps, and stays due
 * forever. On this store (111k orders → ~1,114 pages ≈ 220s) it consumed the
 * cron's remaining time nightly, the 300s function was killed mid-sweep, so
 * `runSync` never returned, the pipeline never reached recompute, and every
 * customer metric — spend, RFM, lifecycle, reorder status, segment membership —
 * froze for a week while orders kept arriving in the mirror.
 *
 * Deciding up front converts a silent nightly stall into a skip that says why.
 * The sweep still runs off-platform (`pnpm reconcile:full`), where nothing
 * kills it at 300 seconds.
 */
export function fullReconcileFits(orderCount: number, budgetMs: number): boolean {
  return Math.ceil(orderCount / PER_PAGE) * PAGE_COST_MS <= budgetMs;
}

/**
 * Weekly id-only FULL reconcile (2026-07-25 audit): the daily reconcile above
 * only re-checks orders CREATED in the last 90 days, so an order trashed later
 * than 90 days after its creation was never a candidate — its revenue stayed in
 * spend/RFM/cohorts forever (permanent overcount, no self-heal). This sweep
 * lists ALL remote order ids (id-only pages — tiny payloads) and diffs against
 * ALL local non-deleted rows, catching a trashed order regardless of age.
 * GET-only (charter); same empty-remote refusal as the daily pass; watermarked
 * in sync_state so runSync triggers it at most weekly.
 */
export async function reconcileDeletedOrdersFull(
  db: DB,
  opts: { budgetMs?: number } = {},
): Promise<{ scanned: number; marked: number; pages: number; revived: number; aborted?: boolean }> {
  const remote = new Set<number>();
  let pages = 0;
  // Time budget. This lists EVERY order id in the store, one page per round trip,
  // inside a function the platform kills at 300s. Past ~40-60k orders that limit
  // arrives mid-listing — and a kill is the worst possible outcome: `finally`
  // never runs, so WOO_SYNC_LOCK stays held until its TTL (every push in that
  // window defers to the backlog), caches are never busted, the backlog is not
  // drained, and the sync row is stuck "running" forever. Stopping cleanly and
  // retrying on the next tick costs nothing, because the watermark below is only
  // stamped for a COMPLETED sweep.
  const deadline = Date.now() + (opts.budgetMs ?? 120_000);
  for await (const batch of paginate<{ id: number }>("orders", { status: "any", _fields: "id" })) {
    pages += 1;
    for (const r of batch) remote.add(r.id);
    if (Date.now() >= deadline) {
      // Abort WITHOUT marking anything: a partial remote id-set would make every
      // order it never reached look deleted.
      console.warn(`[woo] full order reconcile: budget spent after ${pages} page(s) — retrying on the next tick`);
      return { scanned: 0, marked: 0, pages, revived: 0, aborted: true };
    }
  }

  const local = await db
    .select({ id: wooOrders.id })
    .from(wooOrders)
    .where(ne(wooOrders.status, "deleted_remote"));

  const res = await markMissingOrders(db, remote, local, "the full history");
  const revived = await revivePresentOrders(db, remote);
  // Stamp the watermark only after a completed sweep, so a failed/aborted run
  // retries on the next daily tick instead of waiting a week.
  await bumpState(db, FULL_RECONCILE_ENTITY, null, res.marked);
  return { ...res, pages, revived };
}

/**
 * Self-heal the other direction: an order marked `deleted_remote` that IS in the
 * store's id list gets re-pulled. Nothing else can recover such a row — every
 * local scan skips `deleted_remote`, and an untouched order never bumps its
 * date_modified for the incremental to notice — so without this, one bad mark is
 * permanent, and its revenue stays missing from every paid-status figure.
 */
export async function revivePresentOrders(db: DB, remote: Set<number>): Promise<number> {
  const marked = await db
    .select({ id: wooOrders.id })
    .from(wooOrders)
    .where(eq(wooOrders.status, "deleted_remote"));
  const alive = marked.filter((o) => remote.has(o.id)).map((o) => o.id);
  if (!alive.length) return 0;

  const stats: OrderStats = { pages: 0, fetched: 0, upserted: 0, maxMod: null };
  for (const ids of chunk(alive, 100)) {
    const page = await wooGet<WooOrderRaw>("orders", { ...ORDER_PARAMS, include: ids.join(","), per_page: 100 });
    await processOrderBatch(db, page.data ?? [], stats);
  }
  console.warn(`[woo] reconcile: ${alive.length} order(s) marked deleted_remote are still in the store → re-pulled`);
  return alive.length;
}

