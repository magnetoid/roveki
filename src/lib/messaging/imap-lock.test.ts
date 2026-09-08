import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Cross-tick lock for the IMAP poll. The cron fires every ~10 min with a 120s
 * budget; if a poll overruns, the next tick would start concurrently and two
 * polls would race the same mailbox's UID watermark. pollAllMailboxes must take
 * a single "imap-poll" lock first and cleanly skip if another poll holds it.
 */
let imap: typeof import("@/lib/messaging/imap");
let lock: typeof import("@/lib/db-lock");

before(async () => {
  await installTestDb();
  imap = await import("@/lib/messaging/imap");
  lock = await import("@/lib/db-lock");
});
beforeEach(resetTestDb);
after(teardownTestDb);

test("pollAllMailboxes skips when another poll already holds the lock", async () => {
  // Simulate an in-flight poll from a previous tick.
  const held = await lock.tryAcquireLock("imap-poll", 300);
  assert.ok(held, "pre-acquired the imap-poll lock");

  const result = await imap.pollAllMailboxes({ max: 10 });
  assert.equal(result.skipped, "already running", "second concurrent poll backs off");
  assert.equal(result.mailboxes, 0, "it did no work");
  assert.equal(result.fetched, 0);
});

test("pollAllMailboxes runs (and releases the lock) when nothing holds it", async () => {
  // No lock held, imap not configured in the fixture → it runs and returns a
  // normal (non-skipped) empty result, NOT the skip sentinel.
  const result = await imap.pollAllMailboxes({ max: 10 });
  assert.equal(result.skipped, undefined, "not skipped — it actually ran");

  // And it released the lock, so a subsequent tick can acquire it.
  const after = await lock.tryAcquireLock("imap-poll", 300);
  assert.ok(after, "lock was released after the poll finished");
});
