/**
 * Orders: the batch upsert every path funnels through, the single-order
 * upsert for webhooks, the push backlog, order-detail enrichment, and the
 * paged order sync itself.
 *
 * Split from the single 1,393-line sync.ts on its own section markers (ADR
 * 0025): the seams were already drawn, they just were not files.
 */
import { sql, eq, and, lt, inArray } from "drizzle-orm";
import { getDb, type DB } from "@/db";
import { wooOrders, wooOrderItems, wooPushBacklog } from "@/db/schema";
import { wooGet, type WooGetBudget, type WooOrderRaw } from "../client";
import { contactFromBilling, upsertContacts, type ContactInput } from "../contacts";
import { releaseLock } from "@/lib/db-lock";

import { monthWindows } from "./contacts";
import { WOO_SYNC_LOCK, acquirePushWriteLock } from "./lock";
import { type EntityStat, gmt, maxDate, norm, numStr, setAllExcept, paginate } from "./shared";
export interface OrderStats {
  fetched: number;
  upserted: number;
  pages: number;
  maxMod: Date | null;
}

export function refundSum(refunds?: Array<{ total?: string }>): string | null {
  if (!refunds?.length) return null;
  const sum = refunds.reduce((a, r) => a + Math.abs(Number(r.total) || 0), 0);
  return sum > 0 ? sum.toFixed(4) : null;
}

/** Latest refund date, when the store's Woo version embeds one (core Woo omits
 * it from the order payload — then we fall back to the order's date_modified,
 * which at refund-detection time IS roughly the refund moment). */
export function latestRefundDate(refunds?: Array<{ date_created_gmt?: string | null }>): Date | null {
  let latest: Date | null = null;
  for (const r of refunds ?? []) {
    if (r.date_created_gmt) latest = maxDate(latest, gmt(r.date_created_gmt));
  }
  return latest;
}

/** Order detail fields (§4/§15/§16) shared by the live sync + the backfill. */
export function orderDetailFields(o: WooOrderRaw) {
  const refundedTotal = refundSum(o.refunds);
  return {
    shippingTotal: numStr(o.shipping_total),
    shippingMethod: o.shipping_lines?.[0]?.method_title ?? null,
    paymentMethod: o.payment_method_title || o.payment_method || null,
    couponCodes: (o.coupon_lines ?? []).map((c) => c.code).filter(Boolean) as string[],
    refundedTotal,
    // The upsert keeps the FIRST non-null value (COALESCE on conflict), so the
    // date_modified approximation can't be dragged forward by later edits.
    refundedAt: refundedTotal ? (latestRefundDate(o.refunds) ?? gmt(o.date_modified_gmt)) : null,
    createdVia: o.created_via ?? null,
    shipping: o.shipping ?? null,
  };
}

export async function processOrderBatch(db: DB, batch: WooOrderRaw[], stats: OrderStats): Promise<void> {
  stats.pages += 1;
  if (!batch.length) return;
  stats.fetched += batch.length;

  const orderRows = batch.map((o) => {
    const dateModified = gmt(o.date_modified_gmt);
    stats.maxMod = maxDate(stats.maxMod, dateModified);
    return {
      id: o.id,
      number: o.number ?? null,
      status: o.status ?? null,
      currency: o.currency ?? null,
      total: numStr(o.total),
      totalTax: numStr(o.total_tax),
      discountTotal: numStr(o.discount_total),
      customerId: o.customer_id ?? null,
      email: o.billing?.email ?? null,
      emailNormalized: norm(o.billing?.email),
      firstName: o.billing?.first_name ?? null,
      lastName: o.billing?.last_name ?? null,
      dateCreated: gmt(o.date_created_gmt),
      datePaid: gmt(o.date_paid_gmt),
      dateCompleted: gmt(o.date_completed_gmt),
      dateModified,
      itemsCount: (o.line_items ?? []).length,
      ...orderDetailFields(o),
      // Orders are high-volume; raw is unused by analytics and would bloat the DB.
      raw: null,
      syncedAt: new Date(),
    };
  });
  await db
    .insert(wooOrders)
    .values(orderRows)
    .onConflictDoUpdate({
      target: wooOrders.id,
      set: {
        ...setAllExcept(wooOrders, ["id", "refundedAt"]),
        // Sticky: keep the first-seen refund date. The fallback approximates it
        // by date_modified at detection time; without COALESCE every later edit
        // to the order would drag the "refunded" date forward.
        refundedAt: sql`COALESCE(${wooOrders.refundedAt}, excluded.refunded_at)`,
      },
    });

  // Replace line items for these orders (handles edits/refunds cleanly).
  const ids = batch.map((o) => o.id);
  await db.delete(wooOrderItems).where(inArray(wooOrderItems.orderId, ids));
  const itemRows = batch.flatMap((o) =>
    (o.line_items ?? []).map((li) => ({
      id: li.id,
      orderId: o.id,
      productId: li.product_id ?? null,
      variationId: li.variation_id ?? null,
      name: li.name ?? null,
      sku: li.sku ?? null,
      quantity: li.quantity ?? null,
      subtotal: numStr(li.subtotal),
      total: numStr(li.total),
    })),
  );
  if (itemRows.length) {
    await db
      .insert(wooOrderItems)
      .values(itemRows)
      .onConflictDoUpdate({ target: wooOrderItems.id, set: setAllExcept(wooOrderItems, ["id"]) });
  }

  // Capture contact details (phone, clinic=company, address) from order billing.
  await upsertContacts(
    batch
      .map((o) => contactFromBilling(o.billing, gmt(o.date_created_gmt)))
      .filter((c): c is ContactInput => c !== null),
  );

  stats.upserted += orderRows.length;
}

/**
 * Fetch ONE order from Woo REST by id and upsert it — the targeted push path.
 * The WordPress plugin signals `{event, id}` and we pull the *authoritative*
 * record from Woo (charter: read-only) rather than trusting a pushed payload, so
 * a forged trigger can never inject fake revenue. Idempotent by Woo order id (the
 * same `processOrderBatch` upsert the incremental pull uses), so a pushed order
 * and a later cron-pulled order converge on one row. Returns `{ found:false }`
 * for a forged/deleted id (Woo returns an empty `include` set) so the caller
 * no-ops safely. Returns the order's normalized billing email (or null for a
 * guest) so the caller can refresh that one customer's metrics instantly.
 */
export async function upsertOrderById(
  id: number,
  opts: { budget?: WooGetBudget; queueOnFailure?: boolean } = {},
): Promise<{ found: boolean; email: string | null; deferred?: boolean; status?: string | null }> {
  const db = await getDb();
  // The single-resource endpoint returns an object; use the collection filtered by
  // `include` so wooGet's array contract holds, with the same field set as the pull.
  //
  // A TRANSIENT failure here (store timeout, 5xx, WAF throttle) must not lose the
  // event. The plugin pushes non-blocking and never reads our response, so it
  // will never retry for us — an order dropped here was simply absent from the
  // CRM until the next full pull, up to a day later, which reads as "revenue
  // missing from today's numbers". Queue it instead; the backlog drain retries.
  let page: Awaited<ReturnType<typeof wooGet<WooOrderRaw>>>;
  try {
    page = await wooGet<WooOrderRaw>("orders", { ...ORDER_PARAMS, include: id, per_page: 1 }, opts.budget);
  } catch (err) {
    if (opts.queueOnFailure !== false) {
      await queuePushRetry(db, id, err instanceof Error ? err.message : String(err));
      return { found: true, email: null, deferred: true };
    }
    throw err;
  }
  const order = page.data.find((o) => o.id === id) ?? page.data[0];
  if (!order) return { found: false, email: null };
  const stats: OrderStats = { fetched: 0, upserted: 0, pages: 0, maxMod: null };

  // Hold WOO_SYNC_LOCK during processOrderBatch's non-transactional line-item
  // delete+reinsert, so a recompute (which skips while isWooSyncRunning()) can't
  // START mid-write and read torn items — the writer half of the race whose
  // reader-shield shipped v0.5.158 (2026-07-25 audit). Briefly retry to ride out
  // another quick push (they serialise, not drop); if a full sync holds the lock
  // (a long hold), defer — that sync already covers this order.
  const token = await acquirePushWriteLock();
  if (!token) {
    // A full sync holds the lock. Queue the id rather than dropping it: the sync
    // may already be past this order (its incremental phase reads once, then
    // reconciles for minutes), and the plugin pushes non-blocking so it will
    // never retry for us. Drained the moment the sync releases the lock.
    await queuePushRetry(db, id, null);
    return { found: true, email: norm(order.billing?.email), deferred: true };
  }
  try {
    await processOrderBatch(db, [order], stats);
  } finally {
    await releaseLock(WOO_SYNC_LOCK, token);
  }
  // Status travels back so the caller can settle a CRM draft against it
  // without a second read of the row it just wrote.
  return { found: true, email: norm(order.billing?.email), status: order.status ?? null };
}

/**
 * Re-pull every order whose push we deferred, then clear it. Best-effort: an id
 * that fails stays queued for the next drain. Called right after a sync releases
 * the write lock, which is exactly when the backlog can finally be written.
 *
 * STRICTLY time-boxed, because it runs inside a cron whose remaining budget every
 * later step depends on: one Woo GET per id at the sync retry budget is ~5 minutes
 * worst case EACH, so an unbounded loop over a large backlog would blow the
 * function limit and silently cancel the rest of the nightly run. It also stops
 * after a few consecutive failures — if the store is down, hammering it with the
 * whole backlog helps nobody. Anything left stays queued for the next sync.
 */
/**
 * Queue an order id for a retry, recording WHY. `attempts`/`lastError` turn the
 * backlog from a black box into something answerable: a row that keeps failing
 * is visible rather than silently retried forever, and `nextRetryAt` backs off
 * so a store that is down isn't hammered by every drain.
 */
export async function queuePushRetry(db: DB, id: number, error: string | null): Promise<void> {
  const backoffMs = error ? 60_000 : 0; // lock contention retries immediately; a real failure waits
  await db
    .insert(wooPushBacklog)
    .values({ orderId: id, attempts: 1, lastError: error, nextRetryAt: new Date(Date.now() + backoffMs) })
    .onConflictDoUpdate({
      target: wooPushBacklog.orderId,
      set: {
        attempts: sql`${wooPushBacklog.attempts} + 1`,
        lastError: error,
        // Exponential-ish: 1m, 2m, 4m… capped, so a persistent failure stops
        // consuming every drain's budget ahead of ids that would succeed.
        nextRetryAt: sql`now() + least(${wooPushBacklog.attempts} * interval '1 minute', interval '30 minutes')`,
      },
    });
}

/** Backlog rows that have failed enough times to be a real problem rather than a
 * blip — surfaced to admins instead of retried in silence forever. */
export const PUSH_BACKLOG_DEAD_LETTER_ATTEMPTS = 10;

export async function drainPushBacklog(opts: { budgetMs?: number } = {}): Promise<number> {
  const db = await getDb();
  const deadline = Date.now() + (opts.budgetMs ?? 30_000);
  const queued = await db
    .select({ orderId: wooPushBacklog.orderId })
    .from(wooPushBacklog)
    .where(
      and(
        sql`coalesce(${wooPushBacklog.nextRetryAt}, now()) <= now()`,
        lt(wooPushBacklog.attempts, PUSH_BACKLOG_DEAD_LETTER_ATTEMPTS),
      ),
    )
    .limit(200);
  if (!queued.length) return 0;
  let done = 0;
  let consecutiveFailures = 0;
  for (const { orderId } of queued) {
    if (Date.now() >= deadline) {
      console.warn(`[woo] push backlog: budget spent, ${queued.length - done} order(s) stay queued for the next sync`);
      break;
    }
    if (consecutiveFailures >= 3) {
      console.warn("[woo] push backlog: store looks unhealthy — stopping, remaining ids stay queued");
      break;
    }
    try {
      // Page-sized retry budget, not the sync default: this is a catch-up pass
      // with a deadline, so failing fast and retrying next time beats waiting.
      const { deferred } = await upsertOrderById(orderId, { budget: { retries: 1, timeoutMs: 10_000 } });
      if (deferred) continue; // still locked — leave it queued
      await db.delete(wooPushBacklog).where(eq(wooPushBacklog.orderId, orderId));
      done += 1;
      consecutiveFailures = 0;
      // No per-customer metric refresh here: this runs as a sync finishes, and
      // that sync's recompute reconciles metrics for everything it touched.
    } catch (err) {
      consecutiveFailures += 1;
      console.warn(`[woo] push backlog: order ${orderId} failed, staying queued`, err instanceof Error ? err.message : err);
    }
  }
  if (done) console.warn(`[woo] push backlog: re-pulled ${done} order(s) deferred during a sync`);
  return done;
}

// Billing-only field set for the lightweight contact backfill.

export const ORDER_FIELDS =
  "id,number,status,currency,total,total_tax,discount_total,customer_id," +
  "date_created_gmt,date_paid_gmt,date_completed_gmt,date_modified_gmt,billing,line_items," +
  "shipping_total,payment_method,payment_method_title,created_via,coupon_lines,shipping_lines,refunds,shipping";
export const ORDER_PARAMS = { status: "any", dates_are_gmt: true, _fields: ORDER_FIELDS } as const;

// Detail-only field set for the lightweight order-details backfill (no line_items).
// date_modified_gmt rides along as the refunded_at fallback (see orderDetailFields).
export const ORDER_DETAIL_FIELDS =
  "id,date_modified_gmt,shipping_total,payment_method,payment_method_title,created_via,coupon_lines,shipping_lines,refunds,shipping";

/** Backfill order detail fields (shipping/payment/coupons/refunds) into existing
 * woo_orders rows — detail-only (no order/line rewrite), month-windowed. §4/§15/§16. */
export async function syncOrderDetails(
  opts: { after?: Date } = {},
): Promise<{ updated: number; pages: number }> {
  const db = await getDb();
  let updated = 0;
  let pages = 0;
  const startBound = opts.after ?? new Date(Date.UTC(2015, 0, 1));
  const DETAIL_SET = {
    shippingTotal: sql`excluded.shipping_total`,
    shippingMethod: sql`excluded.shipping_method`,
    paymentMethod: sql`excluded.payment_method`,
    couponCodes: sql`excluded.coupon_codes`,
    refundedTotal: sql`excluded.refunded_total`,
    refundedAt: sql`COALESCE(${wooOrders.refundedAt}, excluded.refunded_at)`,
    createdVia: sql`excluded.created_via`,
    shipping: sql`excluded.shipping`,
    syncedAt: new Date(),
  };
  for (const win of monthWindows(startBound, new Date())) {
    for await (const batch of paginate<WooOrderRaw>("orders", {
      status: "any",
      dates_are_gmt: true,
      _fields: ORDER_DETAIL_FIELDS,
      ...win,
    })) {
      pages += 1;
      if (!batch.length) continue;
      const rows = batch.map((o) => ({ id: o.id, ...orderDetailFields(o) }));
      await db
        .insert(wooOrders)
        .values(rows)
        .onConflictDoUpdate({ target: wooOrders.id, set: DETAIL_SET });
      updated += rows.length;
    }
  }
  return { updated, pages };
}

/** How far back the daily deleted-order reconciliation looks. Trash usually
 * happens near creation and Woo auto-purges trash after ~30 days, so 90 days
 * catches both phases without re-listing the store's whole history. */

export async function syncOrders(
  db: DB,
  opts: {
    modifiedAfter?: Date;
    after?: Date;
    /** Called after every processed page — the incremental pass is ordered by
     * `modified` ASC, so persisting maxMod here checkpoints monotone progress:
     * a platform-kill mid-way through an oversized delta (bulk store edit)
     * resumes where it left off instead of re-pulling the whole delta on every
     * tick, forever (audit W5). */
    onProgress?: (stats: EntityStat & { maxMod: Date | null }) => Promise<void>;
  } = {},
): Promise<EntityStat & { maxMod: Date | null }> {
  const stats: OrderStats = { fetched: 0, upserted: 0, pages: 0, maxMod: null };

  // Incremental: a single pass filtered by modified_after (small volume).
  if (opts.modifiedAfter) {
    for await (const batch of paginate<WooOrderRaw>("orders", {
      ...ORDER_PARAMS,
      modified_after: opts.modifiedAfter.toISOString(),
      orderby: "modified",
    })) {
      await processOrderBatch(db, batch, stats);
      if (opts.onProgress) await opts.onProgress(stats);
    }
    return stats;
  }

  // Full backfill: window month-by-month so pagination offsets stay shallow and
  // fast — essential for large stores (100k+ orders) over the REST API.
  const startBound = opts.after ?? new Date(Date.UTC(2015, 0, 1));
  let winStart = new Date(Date.UTC(startBound.getUTCFullYear(), startBound.getUTCMonth(), 1));
  const now = new Date();
  while (winStart <= now) {
    const winEnd = new Date(Date.UTC(winStart.getUTCFullYear(), winStart.getUTCMonth() + 1, 1));
    for await (const batch of paginate<WooOrderRaw>("orders", {
      ...ORDER_PARAMS,
      after: winStart.toISOString(),
      before: winEnd.toISOString(),
    })) {
      await processOrderBatch(db, batch, stats);
    }
    winStart = winEnd;
  }
  return stats;
}

