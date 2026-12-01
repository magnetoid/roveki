/**
 * The Medusa sync runner: takes the lock, budgets each phase, and drives the
 * entities in the order the mirror needs them.
 *
 * Order matters and is not arbitrary. Products first so an order's line items
 * can point at a product row; customers next so an order can point at a
 * customer; orders last. Each entity keeps its own checkpoint, so a run that
 * dies after products resumes without re-reading them.
 */
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { syncRuns } from "@/db/schema";
import { isLockHeld, refreshLock, releaseLock, tryAcquireLock } from "@/lib/db-lock";
import { bustCache } from "@/lib/cache";
import { deadline } from "@/lib/runtime/deadline";
import { ordersCurrency } from "@/lib/analytics/queries";
import { syncCustomers } from "./customers";
import { syncOrders } from "./orders";
import { syncProducts } from "./products";
import type { SyncResult, SyncType } from "./shared";

const MEDUSA_SYNC_LOCK = "medusa-sync";
const LOCK_TTL_SECONDS = 15 * 60;
const HEARTBEAT_MS = 60_000;

/** Products and customers are smaller and slower-changing than orders, so they
 * get a minority of the clock when one is imposed and orders get the rest. */
const PRODUCT_BUDGET_SHARE = 0.2;
const CUSTOMER_BUDGET_SHARE = 0.3;

let running = false;

/** True when a Medusa sync is running in this process or any other. */
export async function isMedusaSyncRunning(): Promise<boolean> {
  return running || (await isLockHeld(MEDUSA_SYNC_LOCK, LOCK_TTL_SECONDS));
}

export async function runSync(opts: {
  type: SyncType;
  trigger?: "manual" | "scheduled";
  budgetMs?: number;
}): Promise<SyncResult> {
  const started = Date.now();
  const entities: SyncResult["entities"] = {};

  if (running) throw new Error("A sync is already running");
  running = true;

  const token = await tryAcquireLock(MEDUSA_SYNC_LOCK, LOCK_TTL_SECONDS);
  if (!token) {
    running = false;
    throw new Error("A sync is already running");
  }

  const heartbeat = setInterval(() => {
    void refreshLock(MEDUSA_SYNC_LOCK, token, LOCK_TTL_SECONDS);
  }, HEARTBEAT_MS);

  const db = await getDb();
  const [run] = await db
    .insert(syncRuns)
    .values({ type: opts.type, status: "running", trigger: opts.trigger ?? "manual" })
    .returning({ id: syncRuns.id });

  const incremental = opts.type === "incremental";
  const clock = deadline(opts.budgetMs);
  /** A share of what is LEFT, read at the moment the phase starts — so a slow
   * earlier phase shrinks the later ones instead of overrunning the total. */
  const slice = (share: number) =>
    clock.unbounded ? undefined : Math.max(0, Math.round(clock.remaining() * share));

  try {
    // The orders' own currency (else USD, as before the store switch existed): the sync
    // must write the same prices whatever the Online store switch says.
    const currency = await ordersCurrency().then((c) => c ?? "USD").catch(() => null);

    entities.products = await syncProducts(incremental, currency, clock, { timeoutMs: slice(PRODUCT_BUDGET_SHARE) });
    if (!clock.expired()) {
      entities.customers = await syncCustomers(incremental, clock, { timeoutMs: slice(CUSTOMER_BUDGET_SHARE) });
    }
    if (!clock.expired()) {
      entities.orders = await syncOrders(incremental, clock, { timeoutMs: slice(1) });
    }

    // The rebuild reads what was just written; a stale cached figure beside a
    // fresh order is the kind of inconsistency nobody reports and everybody
    // notices.
    await bustCache("analytics");

    await db
      .update(syncRuns)
      .set({
        status: "success",
        finishedAt: new Date(),
        durationMs: Date.now() - started,
        stats: entities,
      })
      .where(eq(syncRuns.id, run.id));

    return { type: opts.type, status: "success", durationMs: Date.now() - started, entities };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(syncRuns)
      .set({
        status: "error",
        finishedAt: new Date(),
        durationMs: Date.now() - started,
        error: message,
        stats: entities,
      })
      .where(eq(syncRuns.id, run.id))
      .catch(() => {});
    return { type: opts.type, status: "error", durationMs: Date.now() - started, entities, error: message };
  } finally {
    clearInterval(heartbeat);
    await releaseLock(MEDUSA_SYNC_LOCK, token);
    running = false;
  }
}
