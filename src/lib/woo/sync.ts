import { getTableColumns, sql, eq, and, gte, lt, ne, inArray, type SQL, type Table } from "drizzle-orm";
import { getDb, type DB } from "@/db";
import { getSyncHistoryMonths } from "@/lib/settings";
import {
  wooOrders,
  wooOrderItems,
  wooCustomers,
  wooProducts,
  wooCategories,
  wooProductCategories,
  syncState,
  syncRuns,
  wooPushBacklog,
} from "@/db/schema";
import {
  wooGet,
  type WooGetBudget,
  type WooOrderRaw,
  type WooCustomerRaw,
  type WooProductRaw,
  type WooCategoryRaw,
} from "./client";
import { contactFromBilling, upsertContacts, type ContactInput } from "./contacts";
import { tryAcquireLock, releaseLock, refreshLock, isLockHeld } from "@/lib/db-lock";
import { bustCache } from "@/lib/cache";
import { deadline } from "@/lib/runtime/deadline";
import { settleSentDrafts } from "@/lib/crm/order-draft-events";

const PER_PAGE = 100;
/**
 * Re-pull a generous window before the last checkpoint on every incremental.
 * WooCommerce applies the store's local timezone offset to `modified_after`
 * even when `dates_are_gmt=true` — up to +1h during British Summer Time — so a
 * checkpoint-minus-a-few-seconds cutoff silently strands every order modified
 * in that ~1h band. Re-fetching the last day each tick can't strand anything
 * inside a &lt;1-day skew, and the upserts are idempotent so the extra rows are
 * free. Order volume in a day is small (a couple of API pages).
 */
const LOOKBACK_MS = 25 * 60 * 60 * 1000; // 25 hours

export type SyncType = "full" | "incremental";

export interface EntityStat {
  fetched: number;
  upserted: number;
  pages: number;
}

export interface SyncResult {
  runId: number;
  type: SyncType;
  status: "success" | "error";
  durationMs: number;
  entities: Partial<Record<"categories" | "products" | "customers" | "orders" | "reconcile" | "reconcileFull", EntityStat>>;
  error?: string;
}

/* --------------------------------- utils --------------------------------- */

/** Parse a WooCommerce GMT timestamp (no tz suffix) as UTC. */
function gmt(s?: string | null): Date | null {
  if (!s) return null;
  const hasTz = /(Z|[+-]\d\d:?\d\d)$/.test(s);
  const d = new Date(hasTz ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function norm(email?: string | null): string | null {
  const e = email?.trim().toLowerCase();
  return e && e.length ? e : null;
}

/** Coerce WooCommerce numeric strings to null when empty — numeric columns reject "". */
function numStr(v: unknown): string | null {
  if (v == null) return null;
  const t = String(v).trim();
  return t === "" ? null : t;
}

/** Postgres jsonb rejects the NUL character; strip null bytes from the raw payload. */
function cleanRaw<T>(obj: T): T {
  const s = JSON.stringify(obj);
  return s.includes("\\u0000") ? (JSON.parse(s.replace(/\\u0000/g, "")) as T) : obj;
}

/** Start date for the order backfill window; undefined = all history. */
async function historyWindowStart(): Promise<Date | undefined> {
  const months = await getSyncHistoryMonths();
  if (!months) return undefined;
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  return d;
}

/**
 * Columns are camelCase keys mapped to snake_case via the casing config. Mirror
 * drizzle's snake_case conversion so `excluded.<col>` references the real column
 * name (column.name holds the camelCase key, which is wrong for EXCLUDED refs).
 */
function toSnakeCase(input: string): string {
  const words =
    input.replace(/['’]/g, "").match(/[\da-z]+|[A-Z]+(?![a-z])|[A-Z][\da-z]+/g) ?? [];
  return words.map((w) => w.toLowerCase()).join("_");
}

/** Build a drizzle onConflict `set` that copies every non-key column from EXCLUDED. */
export function setAllExcept(
  table: Table,
  exceptKeys: string[],
): Record<string, SQL> {
  const cols = getTableColumns(table);
  const out: Record<string, SQL> = {};
  for (const key of Object.keys(cols)) {
    if (exceptKeys.includes(key)) continue;
    out[key] = sql`excluded.${sql.identifier(toSnakeCase(key))}`;
  }
  return out;
}

/** Page through a WooCommerce collection ordered by id (stable across writes).
 * Callers may override `orderby` via params (the incremental orders pass uses
 * `modified` so its checkpoint stays monotone with progress — audit W5). */
async function* paginate<T>(
  resource: string,
  params: Record<string, string | number | boolean | undefined>,
): AsyncGenerator<T[]> {
  let page = 1;
  let totalPages = 1;
  do {
    const res = await wooGet<T>(resource, {
      per_page: PER_PAGE,
      orderby: "id",
      order: "asc",
      ...params,
      page,
    });
    totalPages = res.totalPages || 1;
    // A proxy/CDN stripping x-wp-totalpages used to collapse the whole sync to
    // page 1 (audit W11). With no header, a FULL page means "assume more" — the
    // first short page terminates the loop.
    if (!res.hasTotalPages && res.data.length === PER_PAGE && totalPages <= page) totalPages = page + 1;
    yield res.data;
    page += 1;
  } while (page <= totalPages);
}

async function getCheckpoint(db: DB, entity: string): Promise<Date | undefined> {
  const [row] = await db.select().from(syncState).where(eq(syncState.entity, entity));
  if (!row?.lastModified) return undefined;
  return new Date(row.lastModified.getTime() - LOOKBACK_MS);
}

async function bumpState(
  db: DB,
  entity: string,
  maxModified: Date | null,
  count: number,
): Promise<void> {
  const [existing] = await db.select().from(syncState).where(eq(syncState.entity, entity));
  const lastModified = maxModified ?? existing?.lastModified ?? null;
  const totalSynced = (existing?.totalSynced ?? 0) + count;
  const now = new Date();
  await db
    .insert(syncState)
    .values({ entity, lastModified, lastSyncedAt: now, totalSynced })
    .onConflictDoUpdate({
      target: syncState.entity,
      set: { lastModified, lastSyncedAt: now, totalSynced },
    });
}

function maxDate(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

/* ------------------------------- entities -------------------------------- */

async function syncCategories(db: DB): Promise<EntityStat> {
  let fetched = 0;
  let upserted = 0;
  let pages = 0;
  for await (const batch of paginate<WooCategoryRaw>("products/categories", {})) {
    pages += 1;
    if (!batch.length) continue;
    fetched += batch.length;
    await db
      .insert(wooCategories)
      .values(
        batch.map((c) => ({
          id: c.id,
          name: c.name ?? null,
          slug: c.slug ?? null,
          parent: c.parent ?? null,
          count: c.count ?? null,
          raw: cleanRaw(c),
        })),
      )
      .onConflictDoUpdate({ target: wooCategories.id, set: setAllExcept(wooCategories, ["id"]) });
    upserted += batch.length;
  }
  return { fetched, upserted, pages };
}

async function syncProducts(
  db: DB,
  modifiedAfter?: Date,
  /**
   * Wall clock for this step. Products are pulled by `modified_after` and
   * checkpointed by the caller, so stopping between pages costs latency, never
   * correctness — the next run resumes from the watermark. Unbudgeted, a first
   * run or a bulk catalogue edit can eat the whole function AHEAD of the order
   * sync and the recompute behind it, which is the outage in a different step.
   */
  budgetMs?: number,
): Promise<EntityStat & { maxMod: Date | null; truncated?: boolean }> {
  let fetched = 0;
  let upserted = 0;
  let pages = 0;
  let truncated = false;
  let maxMod: Date | null = null;
  const budget = deadline(budgetMs);
  const params: Record<string, string | boolean> = { dates_are_gmt: true, status: "any" };
  if (modifiedAfter) params.modified_after = modifiedAfter.toISOString();

  for await (const batch of paginate<WooProductRaw>("products", params)) {
    pages += 1;
    if (!batch.length) continue;
    fetched += batch.length;

    const rows = batch.map((p) => {
      const dateModified = gmt(p.date_modified_gmt);
      maxMod = maxDate(maxMod, dateModified);
      return {
        id: p.id,
        name: p.name ?? null,
        slug: p.slug ?? null,
        sku: p.sku ?? null,
        brand: p.brands?.[0]?.name ?? null,
        type: p.type ?? null,
        status: p.status ?? null,
        price: numStr(p.price),
        regularPrice: numStr(p.regular_price),
        totalSales: p.total_sales ?? null,
        dateCreated: gmt(p.date_created_gmt),
        dateModified,
        raw: cleanRaw(p),
        syncedAt: new Date(),
      };
    });
    await db
      .insert(wooProducts)
      .values(rows)
      .onConflictDoUpdate({ target: wooProducts.id, set: setAllExcept(wooProducts, ["id"]) });

    const ids = batch.map((p) => p.id);
    await db.delete(wooProductCategories).where(inArray(wooProductCategories.productId, ids));
    const pcRows = batch.flatMap((p) =>
      (p.categories ?? []).map((c) => ({ productId: p.id, categoryId: c.id })),
    );
    if (pcRows.length) {
      await db.insert(wooProductCategories).values(pcRows).onConflictDoNothing();
    }
    upserted += rows.length;
    // Checked AFTER a page, so a zero budget still makes progress rather than
    // none. `maxMod` is returned as normal, so the caller's checkpoint advances
    // to exactly what was pulled and the next run picks up from there.
    if (budget.expired()) {
      truncated = true;
      console.warn(`[woo] product sync hit its budget after ${fetched} products — resuming from the checkpoint next run`);
      break;
    }
  }
  return { fetched, upserted, pages, maxMod, truncated };
}

async function syncCustomers(
  db: DB,
): Promise<EntityStat & { maxMod: Date | null }> {
  let fetched = 0;
  let upserted = 0;
  let pages = 0;
  let maxMod: Date | null = null;
  // NOTE: the WooCommerce customers collection endpoint has no server-side date
  // filter — `modified_after` is silently ignored by core WC (unlike products and
  // orders). So this always full-scans; callers must gate how often it runs rather
  // than rely on an incremental delta here.
  const params: Record<string, string | boolean> = {
    role: "all",
    _fields:
      "id,email,first_name,last_name,username,is_paying_customer,orders_count,total_spent,date_created_gmt,date_modified_gmt",
  };

  for await (const batch of paginate<WooCustomerRaw>("customers", params)) {
    pages += 1;
    if (!batch.length) continue;
    fetched += batch.length;
    const r = await upsertCustomers(db, batch);
    upserted += r.upserted;
    maxMod = maxDate(maxMod, r.maxMod);
  }
  return { fetched, upserted, pages, maxMod };
}

/**
 * Map + upsert a batch of Woo customers by Woo id (idempotent). Shared by the full
 * customer sync and the registration-push path so both write identical rows.
 */
export async function upsertCustomers(
  db: DB,
  batch: WooCustomerRaw[],
): Promise<{ upserted: number; maxMod: Date | null }> {
  if (!batch.length) return { upserted: 0, maxMod: null };
  let maxMod: Date | null = null;
  const rows = batch.map((c) => {
    const dateModified = gmt(c.date_modified_gmt);
    maxMod = maxDate(maxMod, dateModified);
    return {
      id: c.id,
      email: c.email ?? null,
      emailNormalized: norm(c.email),
      firstName: c.first_name ?? null,
      lastName: c.last_name ?? null,
      username: c.username ?? null,
      isPayingCustomer: c.is_paying_customer ?? null,
      ordersCount: c.orders_count ?? null,
      totalSpent: numStr(c.total_spent),
      dateCreated: gmt(c.date_created_gmt),
      dateModified,
      raw: cleanRaw(c),
      syncedAt: new Date(),
    };
  });
  await db
    .insert(wooCustomers)
    .values(rows)
    .onConflictDoUpdate({ target: wooCustomers.id, set: setAllExcept(wooCustomers, ["id"]) });
  return { upserted: rows.length, maxMod };
}

/**
 * Fetch ONE customer from Woo REST by id and upsert it — the registration-push
 * path (the plugin signals `customer.created`; we pull the authoritative record
 * rather than trust a pushed payload). Idempotent by Woo customer id. Returns the
 * raw customer so the caller can also seed a CRM contact, or null if the id
 * doesn't resolve (forged/deleted).
 */
export async function upsertCustomerById(id: number): Promise<WooCustomerRaw | null> {
  const db = await getDb();
  // role=customer so a WP-core user_register for a non-shopper (staff/admin)
  // resolves to nothing here — only genuine customers become CRM contacts.
  const page = await wooGet<WooCustomerRaw>("customers", { include: id, per_page: 1, role: "customer" });
  const c = page.data.find((x) => x.id === id) ?? page.data[0];
  if (!c) return null;
  await upsertCustomers(db, [c]);
  return c;
}

interface OrderStats {
  fetched: number;
  upserted: number;
  pages: number;
  maxMod: Date | null;
}

function refundSum(refunds?: Array<{ total?: string }>): string | null {
  if (!refunds?.length) return null;
  const sum = refunds.reduce((a, r) => a + Math.abs(Number(r.total) || 0), 0);
  return sum > 0 ? sum.toFixed(4) : null;
}

/** Latest refund date, when the store's Woo version embeds one (core Woo omits
 * it from the order payload — then we fall back to the order's date_modified,
 * which at refund-detection time IS roughly the refund moment). */
function latestRefundDate(refunds?: Array<{ date_created_gmt?: string | null }>): Date | null {
  let latest: Date | null = null;
  for (const r of refunds ?? []) {
    if (r.date_created_gmt) latest = maxDate(latest, gmt(r.date_created_gmt));
  }
  return latest;
}

/** Order detail fields (§4/§15/§16) shared by the live sync + the backfill. */
function orderDetailFields(o: WooOrderRaw) {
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

async function processOrderBatch(db: DB, batch: WooOrderRaw[], stats: OrderStats): Promise<void> {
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
async function queuePushRetry(db: DB, id: number, error: string | null): Promise<void> {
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
const CONTACT_FIELDS = "id,customer_id,date_created_gmt,billing";

/**
 * The (after, before) pairs a month-windowed backfill walks, oldest first.
 *
 * The windows OVERLAP by a second, deliberately.
 *
 * WooCommerce passes `after` and `before` straight to WP_Date_Query, whose
 * bounds are EXCLUSIVE by default. The two backfills below used to end one
 * window at `before: <1st, 00:00:00>` and start the next at `after: <that same
 * instant>` — so an order created exactly then satisfied neither: too late for
 * the window that ended there, too early for the one that began there. It was
 * not fetched by either pass, and nothing anywhere reported a gap.
 *
 * Rare (Woo timestamps are second-resolution, so it needs an order placed in one
 * particular second out of each month) but silent and permanent when it happens:
 * that customer's billing details never reach customer_contact, and that order's
 * shipping, coupons and refund never reach woo_orders.
 *
 * Nudging each window's `after` back one second closes the seam. The cost is
 * that orders in the final second of a month are fetched by two windows, and
 * both callers are idempotent upserts, so a duplicate fetch costs a row rewrite
 * and nothing else. Overlap is the cheap failure; a gap is the expensive one.
 */
export function monthWindows(from: Date, now: Date): { after: string; before: string }[] {
  const out: { after: string; before: string }[] = [];
  let winStart = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  while (winStart <= now) {
    const winEnd = new Date(Date.UTC(winStart.getUTCFullYear(), winStart.getUTCMonth() + 1, 1));
    out.push({ after: new Date(winStart.getTime() - 1000).toISOString(), before: winEnd.toISOString() });
    winStart = winEnd;
  }
  return out;
}

/** Backfill customer_contact from historical order billing — billing-only
 * (tiny payloads, no order rewrite), month-windowed to keep pagination shallow. */
export async function syncContacts(
  opts: { after?: Date } = {},
): Promise<{ contacts: number; pages: number }> {
  let contacts = 0;
  let pages = 0;
  const startBound = opts.after ?? new Date(Date.UTC(2015, 0, 1));
  for (const win of monthWindows(startBound, new Date())) {
    for await (const batch of paginate<WooOrderRaw>("orders", {
      status: "any",
      dates_are_gmt: true,
      _fields: CONTACT_FIELDS,
      ...win,
    })) {
      pages += 1;
      contacts += await upsertContacts(
        batch
          .map((o) => contactFromBilling(o.billing, gmt(o.date_created_gmt)))
          .filter((c): c is ContactInput => c !== null),
      );
    }
  }
  return { contacts, pages };
}

// Fetch only the fields we store — dramatically smaller/faster responses than
// the full order payload (meta_data, _links, etc.), which we don't keep.
const ORDER_FIELDS =
  "id,number,status,currency,total,total_tax,discount_total,customer_id," +
  "date_created_gmt,date_paid_gmt,date_completed_gmt,date_modified_gmt,billing,line_items," +
  "shipping_total,payment_method,payment_method_title,created_via,coupon_lines,shipping_lines,refunds,shipping";
const ORDER_PARAMS = { status: "any", dates_are_gmt: true, _fields: ORDER_FIELDS } as const;

// Detail-only field set for the lightweight order-details backfill (no line_items).
// date_modified_gmt rides along as the refunded_at fallback (see orderDetailFields).
const ORDER_DETAIL_FIELDS =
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
const RECONCILE_DAYS = 90;

/** Watermark row for the windowed deleted-order pass (see the call site for why
 * it must not run on every incremental). */
const DELETED_RECONCILE_ENTITY = "orders_reconcile";

/** Has this reconcile pass gone long enough without running? Watermarks live in
 * `sync_state` alongside the entity high-water marks, so the cadence is shared
 * across serverless instances rather than per-instance memory. */
async function reconcileDue(db: DB, entity: string, everyMs: number): Promise<boolean> {
  const [row] = await db.select({ at: syncState.lastSyncedAt }).from(syncState).where(eq(syncState.entity, entity));
  return !row?.at || Date.now() - row.at.getTime() >= everyMs;
}

async function markReconcileRun(db: DB, entity: string): Promise<void> {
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
function chunk<T>(xs: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

/**
 * Ask the store directly whether these specific orders exist, returning the ids
 * that genuinely don't. Throws if the check itself fails — the caller must then
 * mark NOTHING, because "we couldn't ask" is not "it's gone".
 */
async function confirmMissing(ids: number[]): Promise<number[]> {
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
async function markMissingOrders(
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

const FULL_RECONCILE_ENTITY = "reconcile_full";
const FULL_RECONCILE_INTERVAL_MS = 7 * 24 * 3600_000;

/** True when the weekly full reconcile hasn't run in the last 7 days. */
export async function fullReconcileDue(db: DB): Promise<boolean> {
  const [row] = await db.select().from(syncState).where(eq(syncState.entity, FULL_RECONCILE_ENTITY));
  const last = row?.lastSyncedAt ? new Date(row.lastSyncedAt).getTime() : 0;
  return Date.now() - last > FULL_RECONCILE_INTERVAL_MS;
}

/** Rough wall-clock cost of one listing page, from observed cron timings. Used
 * only to decide whether a sweep can finish — never to pace one. */
const PAGE_COST_MS = 200;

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
async function revivePresentOrders(db: DB, remote: Set<number>): Promise<number> {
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

/* -------------------------------- runner --------------------------------- */

let running = false;

const WOO_SYNC_LOCK = "woo-sync";
// Longer than any real incremental sync, short enough to reclaim promptly after
// a crash. A FULL backfill runs far longer than this (100k+ orders → 30-90 min),
// so it must heartbeat (refreshLock) faster than the TTL or a concurrent cron
// incremental would reclaim the lapsed lock and run on half-imported data.
const WOO_SYNC_LOCK_TTL_SECONDS = 10 * 60;
// Heartbeat comfortably inside the TTL so a slow window can't let the lock lapse.
const WOO_SYNC_HEARTBEAT_MS = 2 * 60 * 1000;
// Push-path (upsertOrderById) lock acquisition: retry briefly (~1.5s) so a quick
// concurrent push serialises rather than getting dropped, then give up so a
// long-running full sync doesn't stall the webhook — the sync covers the order.
const PUSH_WRITE_LOCK_TRIES = 15;
const PUSH_WRITE_LOCK_RETRY_MS = 100;

/** Acquire WOO_SYNC_LOCK for a single push-path order write, retrying briefly.
 * Returns a token to release, or null if the lock stayed held (defer). */
async function acquirePushWriteLock(): Promise<string | null> {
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
const PRODUCT_BUDGET_SHARE = 0.25;

const MIN_RECONCILE_MS = 20_000;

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
  if (running) throw new Error("A sync is already running");
  running = true;

  // Cross-instance guard: the in-memory `running` flag only prevents overlap
  // within one serverless instance. A DB lock stops two instances (e.g. a Woo
  // webhook on one, a manual "Sync" on another) pulling in parallel and doubling
  // Woo REST calls into rate-limit territory. A crashed holder is reclaimed after
  // the TTL. Callers already handle the "already running" throw.
  const lockToken = await tryAcquireLock(WOO_SYNC_LOCK, WOO_SYNC_LOCK_TTL_SECONDS);
  if (!lockToken) {
    running = false;
    throw new Error("A sync is already running");
  }

  // Don't start mutating orders/line-items while recompute is reading them
  // (symmetric to recompute's isWooSyncRunning guard). Checked by lock key to
  // avoid a circular import with recompute.ts. Skip cleanly — the next tick
  // catches up. ("recompute"/900s mirror recompute.ts's RECOMPUTE_LOCK.)
  if (await isLockHeld("recompute", 900)) {
    running = false;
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
    running = false;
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
