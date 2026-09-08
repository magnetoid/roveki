import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Store events as an automation trigger.
 *
 * Every OTHER trigger in this engine asks a question about the present — "who is
 * overdue now", "who currently has this tag" — so switching one on can only ever
 * match today's state. A store event is a STREAM, and store_events keeps
 * thirteen months.
 *
 * That difference is the whole risk. Without a horizon, enabling "when an order
 * is paid, thank them" enrols every customer who paid in the last year and
 * thanks them for orders placed months ago. The engine's enrollment de-dup does
 * NOT save you: it stops the second send, never the first flood.
 *
 * These tests exist to make that flood impossible to reintroduce.
 */

let engine: typeof import("./engine");
let events: typeof import("@/lib/woo/store-events");

before(async () => {
  await installTestDb(); // these assert on triggerCandidates, not on rows directly
  engine = await import("./engine");
  events = await import("@/lib/woo/store-events");
});
after(async () => {
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
});

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
const trigger = { type: "event", event: "store_event", storeEvent: "order.paid" } as const;

test("a switch-on horizon stops a year of history flooding in", async () => {
  // The bug this column exists to prevent. Three customers paid long before the
  // automation was created; one paid after it was switched on. Only the last is
  // a candidate — the others already had their thank-you moment, months ago.
  for (const [i, key] of ["old1@x.com", "old2@x.com", "old3@x.com"].entries()) {
    await events.recordStoreEvent({ event: "order.paid", entityId: 100 + i, deliveryId: `old-${i}`, customerKey: key, occurredAt: daysAgo(200) });
  }
  const switchedOn = daysAgo(1);
  await events.recordStoreEvent({ event: "order.paid", entityId: 200, deliveryId: "new-1", customerKey: "fresh@x.com", occurredAt: new Date() });

  const keys = await engine.triggerCandidates(trigger, switchedOn);
  assert.deepEqual(keys, ["fresh@x.com"], "only events after the switch-on may enrol");
});

test("no horizon matches NOTHING, not everything", async () => {
  // Automations created before this column have a null horizon. Failing closed
  // costs one manual re-enable; failing open costs a year of unsolicited email,
  // which cannot be taken back.
  await events.recordStoreEvent({ event: "order.paid", entityId: 1, deliveryId: "n1", customerKey: "a@x.com" });
  assert.deepEqual(await engine.triggerCandidates(trigger, null), [], "a missing horizon must match nothing");
  assert.deepEqual(await engine.triggerCandidates(trigger, undefined), []);
});

test("only the requested event enrols", async () => {
  const from = daysAgo(7);
  await events.recordStoreEvent({ event: "order.paid", entityId: 1, deliveryId: "e1", customerKey: "paid@x.com" });
  await events.recordStoreEvent({ event: "order.refunded", entityId: 2, deliveryId: "e2", customerKey: "refunded@x.com" });
  await events.recordStoreEvent({ event: "order.cancelled", entityId: 3, deliveryId: "e3", customerKey: "cancelled@x.com" });

  assert.deepEqual(await engine.triggerCandidates(trigger, from), ["paid@x.com"]);
  assert.deepEqual(
    await engine.triggerCandidates({ type: "event", event: "store_event", storeEvent: "order.refunded" }, from),
    ["refunded@x.com"],
  );
});

test("a customer who paid twice is one candidate, not two", async () => {
  // triggerCandidates feeds an enrolment that is unique per (automation,
  // customer), but returning duplicates would inflate the cap accounting and
  // make the enrolled count lie.
  const from = daysAgo(7);
  await events.recordStoreEvent({ event: "order.paid", entityId: 1, deliveryId: "d1", customerKey: "twice@x.com" });
  await events.recordStoreEvent({ event: "order.paid", entityId: 2, deliveryId: "d2", customerKey: "twice@x.com" });
  assert.deepEqual(await engine.triggerCandidates(trigger, from), ["twice@x.com"]);
});

test("a guest order (no contact) never enrols", async () => {
  // customerKey is null for guests. Enrolling a null key would either crash the
  // step interpreter or send to nobody; either way it must not become a row.
  const from = daysAgo(7);
  await events.recordStoreEvent({ event: "order.paid", entityId: 1, deliveryId: "g1", customerKey: null });
  assert.deepEqual(await engine.triggerCandidates(trigger, from), []);
});

test("a store_event trigger with no event named matches nothing", async () => {
  const from = daysAgo(7);
  await events.recordStoreEvent({ event: "order.paid", entityId: 1, deliveryId: "x1", customerKey: "a@x.com" });
  assert.deepEqual(await engine.triggerCandidates({ type: "event", event: "store_event" }, from), []);
});

test("store_event runs on the fast tick, like the other event triggers", async () => {
  // A thank-you that arrives the next morning is not a thank-you. Event triggers
  // are the ones the frequent tick exists for.
  assert.equal(engine.shouldEnroll(trigger, "events"), true);
  assert.equal(engine.shouldEnroll(trigger, "all"), true);
  assert.equal(engine.shouldEnroll(trigger, "none"), false);
});
