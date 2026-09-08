import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * The durable recompute-intent queue. Every property here exists because the
 * old in-memory debounce lost work: an order could be written to the mirror and
 * then never reach metrics, RFM or segments until some unrelated later event
 * happened to trigger a recompute.
 */

let q: typeof import("./recompute-queue");

before(async () => {
  await installTestDb();
  q = await import("./recompute-queue");
});
after(async () => {
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
});

test("nothing to do when no work has been marked", async () => {
  assert.equal(await q.claimRecomputeIfDue(), null, "an idle system must not recompute on a timer");
});

test("marked work is claimable, and stays pending until a run SUCCEEDS", async () => {
  await q.markRecomputeNeeded();
  const claim = await q.claimRecomputeIfDue();
  assert.ok(claim, "outstanding work is claimable");

  // Claiming is not completing: a claim that then skips (another instance holds
  // the lock) or throws must leave the work outstanding. This is the exact bug —
  // the old code stamped the debounce before knowing the outcome.
  const still = await q.getRecomputeState();
  assert.ok(still.pendingSince, "a claim alone never clears the backlog");
});

test("success clears the backlog and starts the debounce", async () => {
  await q.markRecomputeNeeded();
  const startedAt = (await q.claimRecomputeIfDue())!;
  await q.markRecomputeSucceeded(startedAt);

  const after = await q.getRecomputeState();
  assert.equal(after.pendingSince, null, "backlog cleared");
  assert.ok(after.lastSuccessAt, "success recorded");
  assert.equal(await q.claimRecomputeIfDue(), null, "and nothing left to claim");
});

test("work arriving DURING a run survives that run", async () => {
  // The recompute's reads already happened, so an order landing mid-run is not
  // in its output. Clearing the marker would drop that order from metrics and
  // segments until something unrelated triggered another pass.
  //
  // This is the REAL sequence, and it used to fail. The previous version of this
  // test worked around the bug instead of catching it: it cleared the marker and
  // re-marked AFTER the run start ("simulate a genuinely later arrival"), which
  // is not what happens — production marks intent while the marker is already
  // set, and markRecomputeNeeded deliberately leaves lastModified at the OLDEST
  // pending time. Comparing that against startedAt was therefore true on every
  // run, so the marker was cleared every time, mid-run arrivals included.
  await q.markRecomputeNeeded(); // order A, before the run
  const startedAt = (await q.claimRecomputeIfDue())!;

  await new Promise((r) => setTimeout(r, 5));
  await q.markRecomputeNeeded(); // order B, WHILE the run is in flight
  await q.markRecomputeSucceeded(startedAt);

  const after = await q.getRecomputeState();
  assert.ok(after.pendingSince, "order B is still outstanding — its recompute never happened");
  assert.ok(await q.claimRecomputeIfDue(0), "and the next tick picks it up");
});

test("a run with NO mid-flight arrivals does clear the backlog", async () => {
  // The other half: the guard must not become "never clear", or every run would
  // leave a permanent backlog and the staleness watchdog would alert forever.
  await q.markRecomputeNeeded();
  const startedAt = (await q.claimRecomputeIfDue())!;
  await q.markRecomputeSucceeded(startedAt);

  const after = await q.getRecomputeState();
  assert.equal(after.pendingSince, null, "nothing arrived mid-run, so nothing is outstanding");
});

test("markRecomputeNeeded keeps the EARLIEST pending time", async () => {
  // So the age of the backlog reflects how long the oldest un-recomputed write
  // has been waiting — that age is what the staleness watchdog alerts on. A
  // burst that kept pushing the marker forward would hide an ageing backlog.
  await q.markRecomputeNeeded();
  const first = (await q.getRecomputeState()).pendingSince!;
  await new Promise((r) => setTimeout(r, 10));
  await q.markRecomputeNeeded();
  const second = (await q.getRecomputeState()).pendingSince!;
  assert.equal(second.getTime(), first.getTime(), "the marker does not move forward");
});

test("the debounce is shared, not per-instance", async () => {
  // Two instances, one shared timestamp: the second must not get a free run just
  // because it has no memory of the first.
  await q.markRecomputeNeeded();
  const startedAt = (await q.claimRecomputeIfDue())!;
  await q.markRecomputeSucceeded(startedAt);
  await q.markRecomputeNeeded();

  assert.equal(await q.claimRecomputeIfDue(120_000), null, "debounced against the shared last-success");
  assert.ok(await q.claimRecomputeIfDue(0), "and claimable again once the window passes");
});

test("pendingAgeMs reports how far behind the derived data is", () => {
  const now = Date.now();
  assert.equal(q.pendingAgeMs({ pendingSince: null, lastSuccessAt: null }, now), 0);
  assert.equal(q.pendingAgeMs({ pendingSince: new Date(now - 90_000), lastSuccessAt: null }, now), 90_000);
});
