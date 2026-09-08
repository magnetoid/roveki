import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch } from "@/lib/test/fetch-stub";

/**
 * Deep sweep 2026-08-01: the nightly cron's Omnisend consent refresh walked
 * every contact, 250 at a time, with no time budget and no cursor — and it sits
 * AHEAD of the Google Calendar and Tasks syncs, which /api/cron is the only
 * driver for.
 *
 * A platform timeout is not a catchable error. It skips every per-step
 * try/catch and logs nothing. So on a list large enough to exhaust the 300s
 * function, Google sync would simply stop running — silently, and every night,
 * because the pass restarted from page 1 each time and died in the same place.
 * The route's own header describes exactly this hazard and gives the other
 * heavy steps a slice each; this step was added later and never got one.
 *
 * The cursor is not a nicety. A budget WITHOUT one is worse than no budget on a
 * big list: the pass re-reads the same head forever and never reaches the tail,
 * so an unsubscribe near the end stays invisible — the precise harm the step
 * exists to prevent.
 */

let enrich: typeof import("./enrich");
let settings: typeof import("@/lib/settings");

/** A page of `n` contacts, with a next-cursor unless it's the last. */
function page(ids: number[], next: string | null) {
  return {
    contacts: ids.map((i) => ({
      email: `c${i}@x.com`,
      contactID: `id-${i}`,
      status: "subscribed",
      identifiers: [{ type: "email", id: `c${i}@x.com`, channels: { email: { status: "subscribed" } } }],
    })),
    paging: next ? { next: `https://api.omnisend.com/v5/contacts?limit=250&after=${next}` } : {},
  };
}

before(async () => {
  await installTestDb();
  settings = await import("@/lib/settings");
  enrich = await import("./enrich");
});
after(async () => {
  restoreFetch();
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({ omnisendApiKey: "test-key" });
});

// Routes are matched in order by `.find()`, so the cursor-specific ones come
// first and the bare /contacts/ route answers the initial (cursor-less) request.
const paged = () =>
  installFetchStub([
    { match: /after=p2/, reply: { json: page([3], null) } },
    { match: /api\.omnisend\.com/, reply: { json: page([1, 2], "p2") } },
  ]);

test("an unbudgeted pass still walks the whole list and reports done", async () => {
  const stub = paged();
  const r = await enrich.enrichFromOmnisend();
  assert.equal(stub.calls.length, 2, "followed the cursor to the last page");
  assert.equal(r.scanned, 3);
  assert.equal(r.done, true);
  assert.equal(r.nextAfter, null, "nothing to resume — the next pass starts fresh");
});

test("a budget of zero stops after the first page and reports where to resume", async () => {
  const stub = paged();
  const r = await enrich.enrichFromOmnisend({ budgetMs: 0 });

  assert.equal(stub.calls.length, 1, "it must not keep paginating past its budget");
  assert.equal(r.scanned, 2, "the page it did fetch was still processed — no work thrown away");
  assert.equal(r.done, false);
  assert.equal(r.nextAfter, "p2", "the cursor names the page NOT yet fetched");
});

test("resuming from a cursor asks the API for that page, not the first", async () => {
  // If the cursor were dropped on the way back in, a resumed pass would silently
  // restart at page 1 — the tail would never be read and the budget would have
  // made things worse, not better.
  const stub = installFetchStub([{ match: /api\.omnisend\.com/, reply: { json: page([9], null) } }]);
  await enrich.enrichFromOmnisend({ after: "p7" });
  assert.equal(stub.calls.length, 1);
  assert.equal(new URL(stub.calls[0]!.url).searchParams.get("after"), "p7");
});

test("the cursor survives a round trip through sync_state", async () => {
  const { readSyncCursor, writeSyncCursor } = await import("@/lib/runtime/sync-cursor");
  assert.equal(await readSyncCursor("omnisend_consent"), null, "starts fresh");

  await writeSyncCursor("omnisend_consent", "p5", 250);
  assert.equal(await readSyncCursor("omnisend_consent"), "p5");

  // Completing the walk clears it, so the next night re-reads from the top —
  // which is what a REFRESH pass must do, or changes at the head go unseen.
  await writeSyncCursor("omnisend_consent", null, 100);
  assert.equal(await readSyncCursor("omnisend_consent"), null);
});
