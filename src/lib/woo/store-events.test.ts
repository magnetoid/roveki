import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Keeping store events is only useful if the record is TRUE. Two ways it stops
 * being true, and both are cheap to introduce:
 *
 *  - a retried delivery recorded twice, so the timeline invents an order and an
 *    automation later fires twice for one event;
 *  - an event recorded for a pull that failed, so the timeline shows something
 *    that never happened.
 *
 * The de-duplication has to be careful in BOTH directions: over-dedupe and a
 * real second event disappears, which is the shape of the bug that once
 * under-counted revenue by dropping a settling `paid` as a duplicate of the
 * earlier `pending`.
 */

let db: Awaited<ReturnType<typeof installTestDb>>["db"];
let schema: typeof import("@/db/schema");
let mod: typeof import("./store-events");

before(async () => {
  db = (await installTestDb()).db;
  schema = await import("@/db/schema");
  mod = await import("./store-events");
});
after(async () => {
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
});

const rows = async () => db.select().from(schema.storeEvents);

test("the same delivery recorded twice produces ONE row", async () => {
  // The plugin retries a delivery it never got a 2xx for — most often because we
  // DID handle it and the reply missed its timeout. Without the unique key, one
  // retried payment becomes three timeline entries and three automation firings.
  const e = { event: "order.paid", entityId: 5001, deliveryId: "del-1", customerKey: "a@x.com" };
  assert.equal(await mod.recordStoreEvent(e), true, "the first arrival is written");
  assert.equal(await mod.recordStoreEvent(e), false, "the retry is absorbed");
  assert.equal(await mod.recordStoreEvent({ ...e, meta: { status: "processing" } }), false);
  assert.equal((await rows()).length, 1);
});

test("two DIFFERENT deliveries for the same order both record", async () => {
  // The guard against over-dedup. An order legitimately emits several events —
  // created, then paid, then completed — and collapsing those would erase the
  // story the table exists to tell.
  await mod.recordStoreEvent({ event: "order.created", entityId: 5001, deliveryId: "del-a" });
  await mod.recordStoreEvent({ event: "order.paid", entityId: 5001, deliveryId: "del-b" });
  await mod.recordStoreEvent({ event: "order.completed", entityId: 5001, deliveryId: "del-c" });
  const all = await rows();
  assert.equal(all.length, 3);
  assert.deepEqual(all.map((r) => r.event).sort(), ["order.completed", "order.created", "order.paid"]);
});

test("a plugin too old to send a delivery id still records", async () => {
  // Pre-1.15.0 sends no uuid. Postgres allows many NULLs in a unique index, so
  // these record without the guard — correct, because that plugin never retries.
  await mod.recordStoreEvent({ event: "order.paid", entityId: 1 });
  await mod.recordStoreEvent({ event: "order.paid", entityId: 2 });
  assert.equal((await rows()).length, 2, "a null delivery id must not collide with another null");
});

test("a customer's timeline is newest-first and only theirs", async () => {
  const t = (min: number) => new Date(Date.now() - min * 60_000);
  await mod.recordStoreEvent({ event: "order.created", entityId: 1, deliveryId: "d1", customerKey: "a@x.com", occurredAt: t(30) });
  await mod.recordStoreEvent({ event: "order.paid", entityId: 1, deliveryId: "d2", customerKey: "a@x.com", occurredAt: t(10) });
  await mod.recordStoreEvent({ event: "order.paid", entityId: 2, deliveryId: "d3", customerKey: "b@x.com", occurredAt: t(5) });

  const mine = await mod.storeEventsForCustomer("a@x.com");
  assert.equal(mine.length, 2, "another customer's events must not leak in");
  assert.equal(mine[0].event, "order.paid", "newest first");
  assert.equal(mine[1].event, "order.created");
});

test("counts group by event over a window", async () => {
  await mod.recordStoreEvent({ event: "order.paid", entityId: 1, deliveryId: "c1" });
  await mod.recordStoreEvent({ event: "order.paid", entityId: 2, deliveryId: "c2" });
  await mod.recordStoreEvent({ event: "order.refunded", entityId: 3, deliveryId: "c3" });
  const counts = Object.fromEntries((await mod.storeEventCounts(30)).map((c) => [c.event, c.count]));
  assert.equal(counts["order.paid"], 2);
  assert.equal(counts["order.refunded"], 1);
});

test("the purge drops what's past retention and keeps what isn't", async () => {
  // One row per order event is thousands a month on a busy shop, so this table
  // must not be allowed to grow without bound.
  const old = new Date(Date.now() - (mod.STORE_EVENT_RETENTION_DAYS + 5) * 86_400_000);
  const recent = new Date(Date.now() - 5 * 86_400_000);
  await mod.recordStoreEvent({ event: "order.paid", entityId: 1, deliveryId: "p-old", occurredAt: old });
  await mod.recordStoreEvent({ event: "order.paid", entityId: 2, deliveryId: "p-new", occurredAt: recent });

  const purged = await mod.purgeOldStoreEvents();
  assert.equal(purged, 1);
  const left = await rows();
  assert.equal(left.length, 1);
  assert.equal(left[0].deliveryId, "p-new", "the recent event must survive");
});

test("retention is long enough for a year-on-year comparison", async () => {
  // 13 months, not 12: comparing this month against the same month last year
  // needs last year's month to still be there when the comparison runs.
  assert.ok(mod.STORE_EVENT_RETENTION_DAYS >= 395, `${mod.STORE_EVENT_RETENTION_DAYS}d is under a year plus a month`);
});

test("the customer key is canonicalised, so the timeline actually matches", async () => {
  // WooCommerce returns whatever the shopper typed. The order path normalises
  // before it gets here; the customer path hands over " New.Reg@X.COM " raw. If
  // that were stored as-is the row would look fine and the lookup would never
  // match it — a silent failure, so the guarantee belongs in this module rather
  // than in each caller.
  await mod.recordStoreEvent({ event: "customer.created", entityId: 88, deliveryId: "k1", customerKey: " New.Reg@X.COM " });
  const [row] = await rows();
  assert.equal(row.customerKey, "new.reg@x.com");
  assert.equal((await mod.storeEventsForCustomer("new.reg@x.com")).length, 1);
  assert.equal((await mod.storeEventsForCustomer(" NEW.REG@x.com ")).length, 1, "lookup normalises too");
});

test("counting is bounded by the retention window, not by the caller", async () => {
  // A caller asking for 5000 days would otherwise scan everything and report a
  // window the data cannot support — the purge means anything past retention
  // simply isn't there, so a longer window is a promise that can't be kept.
  await mod.recordStoreEvent({ event: "order.paid", entityId: 1, deliveryId: "w1" });
  const counts = await mod.storeEventCounts(99_999);
  assert.equal(counts.find((c) => c.event === "order.paid")?.count, 1);
});

test("an event outside the window is not counted", async () => {
  await mod.recordStoreEvent({ event: "order.paid", entityId: 1, deliveryId: "w2", occurredAt: new Date(Date.now() - 60 * 86_400_000) });
  await mod.recordStoreEvent({ event: "order.paid", entityId: 2, deliveryId: "w3" });
  const counts = await mod.storeEventCounts(30);
  assert.equal(counts.find((c) => c.event === "order.paid")?.count, 1, "only the in-window event counts");
});

test("no events means an empty list, never a fabricated zero row", async () => {
  // The card distinguishes "nothing recorded yet" (usually: the plugin isn't
  // sending) from "a quiet month". Six zeros would read as the latter and be
  // wrong, so the absence has to be visible as absence.
  assert.deepEqual(await mod.storeEventCounts(30), []);
});
