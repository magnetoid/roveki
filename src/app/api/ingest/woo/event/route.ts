import { NextRequest, NextResponse } from "next/server";
import { createHmac } from "node:crypto";
import { z } from "zod";
import { upsertOrderById, upsertCustomerById, isSyncRunning, markOrderDeletedRemote } from "@/lib/woo/sync";
import { recordStoreEvent } from "@/lib/woo/store-events";
import { upsertRegisteredCustomer } from "@/lib/crm/contacts";
import { recomputeAndMaterialize } from "@/lib/pipeline";
import { refreshCustomerMetric } from "@/lib/analytics/recompute";
import { isWooConfigured, getWordpressPushSecret } from "@/lib/settings";
import { requireSiteKey } from "@/lib/connectors/site-key";
import { secretsMatch } from "@/lib/auth/auth";
import { rateLimit } from "@/lib/redis";
import { markRecomputeNeeded, claimRecomputeIfDue, markRecomputeSucceeded } from "@/lib/analytics/recompute-queue";
import { settleDraftForOrder } from "@/lib/crm/order-draft-events";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Signed store → CRM push for the WordPress plugin. The plugin fires a tiny
 * `{event, id}` the moment a Woo order (or, later, a customer) changes; we pull
 * the AUTHORITATIVE record from the Woo REST API by that id and upsert it — never
 * trusting a pushed payload, so a forged trigger can only cause a bounded fetch of
 * a real record (or a 404), never inject fake data (charter: Roveki only GETs Woo).
 *
 * Auth: the publishable site key (constant-time), PLUS — once the plugin has paired
 * and a `wordpressPushSecret` is stored — an `X-Roveki-Signature: sha256=HMAC(secret,
 * rawBody)` (defense-in-depth against amplification). Pre-pairing (no secret yet)
 * we accept, bounded by the rate limit + the authoritative pull.
 *
 * The raw order upsert is awaited (instant + Vercel-safe: the plugin POSTs
 * non-blocking, so it's already gone), while the heavier global recompute is
 * coalesced/debounced and deferred so a burst of order events collapses into one.
 */
const eventSchema = z.object({
  event: z.string().min(1).max(64),
  id: z.union([z.number(), z.string()]),
  /** Delivery id minted by the plugin, stable across ITS retries of one event.
   *  Absent from plugins older than 1.15.0, so it must stay optional. */
  uuid: z.string().min(8).max(64).optional(),
  attempt: z.number().int().min(0).max(50).optional(),
});

const ID_COALESCE_MS = 3_000; // collapse new_order+update_order+status_changed bursts into one pull
const recentIds = new Map<string, number>();

/**
 * Deliveries already handled, keyed by the plugin's delivery id.
 *
 * Long window because it exists for the plugin's RETRY ladder (10s…300s, up to
 * six attempts), which is a completely different thing from the 3s id-coalescing
 * above. That one keys on the ORDER, and dropping a later event for the same
 * order is exactly what under-counted revenue in the 2026-07-25 audit — a
 * settling `paid` state discarded as a duplicate of the earlier `pending` one.
 * This keys on one delivery of one event: a second arrival is the SAME message
 * re-sent because our 2xx didn't get back in time, never a newer state.
 *
 * Best-effort by design, not a correctness guarantee — it is per-instance, so a
 * retry landing elsewhere still pulls. That is harmless: the pull is
 * authoritative and the upsert idempotent, so the worst case is one redundant
 * Woo GET, which is the thing this saves rather than the thing it protects.
 */
const DELIVERY_TTL_MS = 15 * 60_000;
const recentDeliveries = new Map<string, number>();

/**
 * Has this delivery already been handled SUCCESSFULLY?
 *
 * Checking and marking used to be one call, which quietly cancelled the plugin's
 * entire retry ladder. The uuid was recorded before any work ran, so a delivery
 * that failed halfway — a store timeout, a DB blip, the function being killed —
 * left the uuid marked; the plugin's retry then matched it and was answered
 * `200 {duplicate:true}`, and the event was gone. The backoff is
 * `min(300, 10 * 2^attempt)`, so every attempt lands inside this 15-minute
 * window: not one retry in the ladder could get through.
 *
 * Marking only on success means two concurrent copies of the same delivery can
 * both run. That is safe here by construction: `store_events.delivery_id` is
 * UNIQUE, the order/customer upserts are idempotent by design, and WOO_SYNC_LOCK
 * serialises the writes. Re-doing work is cheap; losing an order event is not.
 */
function wasDelivered(uuid: string): boolean {
  const now = Date.now();
  if (recentDeliveries.size > 2000) {
    for (const [k, t] of recentDeliveries) if (now - t > DELIVERY_TTL_MS) recentDeliveries.delete(k);
  }
  const last = recentDeliveries.get(uuid);
  return last !== undefined && now - last < DELIVERY_TTL_MS;
}

/** Record a delivery as handled. Call ONLY once the work has actually landed. */
function markDelivered(uuid: string): void {
  recentDeliveries.set(uuid, Date.now());
}
// Background recompute is disabled in unit tests (it would race resetTestDb); the
// synchronous raw upsert — the behaviour under test — always runs.
let recomputeOnEvent = true;

/** Test seams: reset the in-module coalesce state / disable the recompute. */
export function __resetIngestEventState() {
  recentIds.clear();
  recentDeliveries.clear();
}
export function __setRecomputeOnEvent(v: boolean) {
  recomputeOnEvent = v;
}

/** True (and records the id) if this id was just processed — so duplicate hook
 * bursts for the same order don't each fire a redundant Woo GET. */
function coalesced(key: string): boolean {
  const now = Date.now();
  if (recentIds.size > 1000) {
    for (const [k, t] of recentIds) if (now - t > ID_COALESCE_MS) recentIds.delete(k);
  }
  const last = recentIds.get(key);
  if (last !== undefined && now - last < ID_COALESCE_MS) return true;
  recentIds.set(key, now);
  return false;
}

/**
 * Record that derived data is behind, then recompute if it's our turn.
 *
 * The intent is marked DURABLY and first, so it survives everything that can
 * stop the recompute happening here: the debounce, another instance holding the
 * lock, a crash, or the function being frozen mid-flight. Previously all of
 * those silently dropped the work — the order stayed in the mirror but out of
 * metrics, RFM and segments until some later unrelated event triggered a
 * recompute, potentially not until the 02:00 cron.
 */
async function scheduleRecompute(): Promise<void> {
  if (!recomputeOnEvent) return;
  await markRecomputeNeeded();
  // A full sync is mid-flight and will recompute at its end — the marker we just
  // set is what guarantees a pass even if that sync then fails.
  if (isSyncRunning()) return;
  const startedAt = await claimRecomputeIfDue();
  if (!startedAt) return; // debounced; the marker keeps the work outstanding

  const work = recomputeAndMaterialize("scheduled")
    .then(async ({ recompute }) => {
      // ONLY a genuine success clears the backlog. "skipped" means another
      // instance held the lock and this call did nothing at all.
      if (recompute.status === "success") await markRecomputeSucceeded(startedAt);
    })
    .catch((e) => console.error("[ingest/woo/event] recompute failed:", e));
  if (process.env.VERCEL) {
    const { waitUntil } = await import("@vercel/functions");
    waitUntil(work);
  } else {
    void work;
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const auth = await requireSiteKey(req);
  if (!auth.ok) return auth.response;

  const raw = await req.text();

  // Once paired, require a valid HMAC signature over the raw body.
  const secret = await getWordpressPushSecret();
  if (secret) {
    const sig = req.headers.get("x-roveki-signature") ?? "";
    const expected = "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
    if (!secretsMatch(sig, expected)) return NextResponse.json({ error: "bad signature" }, { status: 401 });
  }

  // Cap amplification: the publishable key identifies the site, so bound per-IP.
  const ip = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!(await rateLimit(`woo-event:${ip}`, 240, 60)).ok) {
    return NextResponse.json({ error: "rate limited" }, { status: 429 });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw || "{}");
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const parsed = eventSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "invalid event" }, { status: 400 });
  const { event, uuid } = parsed.data;
  const id = Number(parsed.data.id);
  if (!Number.isFinite(id) || id <= 0) return NextResponse.json({ error: "invalid id" }, { status: 400 });

  // The plugin now retries, so the same delivery can arrive more than once — most
  // often because we DID handle it and our 2xx missed its timeout. Answer 200:
  // a retry that gets an error would be retried again, which is the opposite of
  // what an already-successful delivery needs.
  if (uuid && wasDelivered(uuid)) {
    return NextResponse.json({ ok: true, duplicate: true, event, id });
  }

  /** Success exit. Marks the delivery handled, so a retry is a real duplicate —
   * and a request that throws before reaching one of these marks nothing, which
   * is exactly what lets the plugin's retry through. */
  const done = (payload: Record<string, unknown>) => {
    if (uuid) markDelivered(uuid);
    return NextResponse.json(payload);
  };

  // Return 200 (not an error) when there's nothing to do, so the plugin doesn't
  // treat it as a failure and back off.
  if (!(await isWooConfigured())) return NextResponse.json({ ok: true, skipped: "woo not configured" });

  if (event.startsWith("order.")) {
    // Treat every order.* as "pull fresh": new_order fires before totals settle,
    // and status/update re-fire — the authoritative pull + idempotent upsert
    // converge regardless. A trashed order 404s → found:false → reconcile handles it.
    //
    // Deliberately NOT coalesced: the old leading-edge coalesce kept the FIRST
    // (unsettled `pending`) pull and dropped the settling paid state for 3s,
    // permanently under-counting revenue when REST sync is off (2026-07-25 audit).
    // The single-row pull + idempotent upsert is cheap, WOO_SYNC_LOCK now
    // serialises concurrent writes, and the global recompute is separately
    // debounced (scheduleRecompute) — so no coalescing is needed here.
    const { found, email, deferred, status } = await upsertOrderById(id);
    // The store says this order is gone AND our own pull agrees. Correct the
    // mirror now rather than leaving it counting toward revenue until a reconcile
    // gets to it. Both halves are required: the event alone is not evidence.
    if (event === "order.deleted" && !found && !deferred) {
      const marked = await markOrderDeletedRemote(id);
      if (marked) {
        // An order leaving belongs on the timeline as much as one arriving.
        await recordStoreEvent({ event, entityId: id, deliveryId: uuid, meta: { status: "deleted_remote" } });
        await markRecomputeNeeded();
        await scheduleRecompute();
      }
      return done({ ok: true, order: id, deleted: marked });
    }
    // Deferred = queued for retry (a sync holds the write lock, or the store
    // call failed). The write hasn't happened, so there is nothing to refresh —
    // but the work is now durably outstanding, so still mark intent: the drain
    // that eventually lands it must not be the only thing that remembers.
    if (deferred) {
      await markRecomputeNeeded();
      return done({ ok: true, order: id, deferred: true });
    }
    // Instant per-customer money: refresh THIS customer's absolute metrics
    // (spend/AOV/last order) right away so Customer-360 is correct in ~1s, without
    // waiting for the coalesced global recompute (which reconciles the GLOBAL r/f/m
    // quintiles + segments). Awaited (cheap, single-row) and Vercel-safe — the
    // plugin already POSTed non-blocking, so the request time is off the hot path.
    // Instant per-customer money. This is a no-op while a recompute or sync is
    // running (it refuses to write into a rebuild), which is precisely when the
    // global recompute below is also most likely to be debounced — so the marker
    // set by scheduleRecompute is what stops those two gaps lining up and
    // leaving this customer stale until tomorrow.
    if (found && email) await refreshCustomerMetric(email);
    // Close the loop for the salesperson: if this order came from a CRM draft
    // and the store now says paid (or cancelled), settle the draft and tell its
    // owner. No-ops for the ~all orders that aren't ours.
    if (found && status) await settleDraftForOrder(id, status);
    // Keep the fact that it happened — AFTER the pull, and only when the pull
    // found something. A timeline entry for an order we never fetched would read
    // as fact while being an invention, which is worse than a missing one. The
    // status recorded is the one the STORE just gave us, never the pushed body.
    if (found) {
      await recordStoreEvent({
        event,
        entityId: id,
        deliveryId: uuid,
        customerKey: email ?? null,
        meta: status ? { status } : null,
      });
    }
    await scheduleRecompute();
    return done({ ok: true, order: id, upserted: found });
  }

  // A changed email or address is how a contact record goes quietly stale, so
  // treat it exactly like a new account: pull the authoritative customer and
  // re-upsert. Same handler, because the work is identical and the upsert is
  // idempotent — only the coalesce key differs, so an update immediately after a
  // registration isn't swallowed as a duplicate of it.
  if (event === "customer.created" || event === "customer.updated") {
    // Pull the authoritative Woo customer, then make it visible in Contacts
    // immediately as a `subscriber` (upgrades to `woo` on their first paid
    // order). Idempotent by Woo customer id.
    //
    // The coalesce key includes the event, so a profile edit landing seconds
    // after the registration isn't discarded as a duplicate of it — that is the
    // shape of the bug that dropped settling order states.
    if (coalesced(`${event}:${id}`)) return NextResponse.json({ ok: true, coalesced: true });
    const c = await upsertCustomerById(id);
    if (c?.email) {
      await upsertRegisteredCustomer({ email: c.email, firstName: c.first_name ?? null, lastName: c.last_name ?? null });
    }
    // Same rule as orders: only once the pull actually returned a customer.
    if (c) {
      await recordStoreEvent({ event, entityId: id, deliveryId: uuid, customerKey: c.email ?? null });
    }
    await scheduleRecompute();
    return done({ ok: true, customer: id, upserted: Boolean(c) });
  }

  return done({ ok: true, ignored: event });
}
