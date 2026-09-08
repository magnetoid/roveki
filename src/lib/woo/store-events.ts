/**
 * Recording what the shop told us happened.
 *
 * The ingest route already ACTS on an event — it pulls the authoritative record
 * and updates the mirror. This keeps the fact that it happened, which is what
 * turns "the figures are right" into "you can see the story": a customer's
 * timeline, and something to count.
 *
 * Two rules this module exists to enforce, both easy to get wrong:
 *
 *  1. Record AFTER the pull succeeded, never before. A phantom timeline entry
 *     for an order that was never fetched is worse than a missing one, because
 *     it reads as fact.
 *  2. `meta` is display-only and comes from the pulled record. Nothing that
 *     computes money may read it (ADR 0007 — push the trigger, pull the truth).
 */
import { and, eq, lt, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { storeEvents } from "@/db/schema";

/** How long a store event is kept. Thirteen months so a year-on-year
 *  comparison still has last year's figure to compare against. */
export const STORE_EVENT_RETENTION_DAYS = 400;

/**
 * The customer key is a JOIN KEY, so it is canonicalised here rather than at
 * each call site.
 *
 * WooCommerce hands back whatever the shopper typed — " New.Reg@X.COM " — and
 * the order path already normalises before it reaches us while the customer path
 * does not. Fixing the one caller would leave the next one to rediscover it, and
 * the failure is silent: the row records fine and the timeline lookup simply
 * never matches it.
 */
function customerKeyOf(email?: string | null): string | null {
  const e = email?.trim().toLowerCase();
  return e && e.length ? e : null;
}

export interface RecordStoreEvent {
  event: string;
  entityId: number;
  /** The plugin's delivery id. Absent on plugins older than 1.15.0. */
  deliveryId?: string | null;
  customerKey?: string | null;
  /** Display-only context, taken from the authoritative record. */
  meta?: Record<string, unknown> | null;
  occurredAt?: Date;
}

/**
 * Record one store event, at most once per delivery.
 *
 * `onConflictDoNothing` on the delivery id is the retry guard. The plugin
 * retries a delivery it never got a 2xx for — most often because we DID handle
 * it and the response missed its timeout — so the same delivery arriving twice
 * has to produce one row, or every downstream consumer double-counts.
 *
 * Returns whether a row was actually written, so a caller can tell a genuine
 * first arrival from an absorbed retry without querying again.
 */
export async function recordStoreEvent(e: RecordStoreEvent): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .insert(storeEvents)
    .values({
      event: e.event,
      entityId: e.entityId,
      deliveryId: e.deliveryId ?? null,
      customerKey: customerKeyOf(e.customerKey),
      meta: e.meta ?? null,
      ...(e.occurredAt ? { occurredAt: e.occurredAt } : {}),
    })
    .onConflictDoNothing({ target: storeEvents.deliveryId })
    .returning({ id: storeEvents.id });
  return rows.length > 0;
}

/** One customer's store activity, newest first — the contact timeline. */
export async function storeEventsForCustomer(customerKey: string, limit = 50) {
  const db = await getDb();
  const key = customerKeyOf(customerKey);
  if (!key) return [];
  const n = Math.min(Math.max(Math.trunc(Number(limit)) || 50, 1), 200);
  return db
    .select()
    .from(storeEvents)
    .where(eq(storeEvents.customerKey, key))
    .orderBy(sql`${storeEvents.occurredAt} desc nulls last`, sql`${storeEvents.id} desc`)
    .limit(n);
}

/** How many of each event in a window — the statistics seam. */
export async function storeEventCounts(sinceDays = 30): Promise<{ event: string; count: number }[]> {
  const db = await getDb();
  const days = Math.min(Math.max(Math.trunc(Number(sinceDays)) || 30, 1), STORE_EVENT_RETENTION_DAYS);
  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await db
    .select({ event: storeEvents.event, count: sql<number>`count(*)::int` })
    .from(storeEvents)
    .where(sql`${storeEvents.occurredAt} >= ${since}`)
    .groupBy(storeEvents.event);
  return rows.map((r) => ({ event: r.event, count: Number(r.count) }));
}

/**
 * Drop events past the retention window.
 *
 * This table grows one row per order event — a busy shop is thousands a month —
 * so the purge ships WITH the table rather than after it. An unbounded log is a
 * problem that only shows up once it is expensive to fix.
 */
export async function purgeOldStoreEvents(): Promise<number> {
  const db = await getDb();
  const cutoff = new Date(Date.now() - STORE_EVENT_RETENTION_DAYS * 86_400_000);
  const rows = await db
    .delete(storeEvents)
    .where(and(lt(storeEvents.occurredAt, cutoff)))
    .returning({ id: storeEvents.id });
  if (rows.length) console.warn(`[store-events] purged ${rows.length} event(s) older than ${STORE_EVENT_RETENTION_DAYS}d`);
  return rows.length;
}
