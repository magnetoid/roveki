import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch, type StubRoute } from "@/lib/test/fetch-stub";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * THE PIPELINE CONTRACT: optional work must never starve essential work.
 *
 * `runPipeline` is the orchestration layer that actually broke in August 2026,
 * and it had no test at all. Its parts were each covered; the thing that
 * composed them was not, which is exactly where the fault lived. The sync's
 * OPTIONAL integrity sweeps consumed the whole 300-second function, the platform
 * killed it mid-listing, and `runRecompute` — the step that produces every
 * customer figure in the app — was never reached. For six consecutive nights.
 *
 * What makes that failure mode hard to test is that nothing goes wrong in the
 * ordinary sense. No exception is raised, no error is logged, no catch block
 * runs. A platform kill is not a catchable event. The only way to reproduce it
 * is to make the CLOCK the thing that runs out, which is why the fetch stub
 * grew a `delayMs`.
 *
 * The invariant asserted here is the one the incident violated, stated as
 * plainly as it can be: **give the pipeline a budget and a slow store, and the
 * recompute still happens.**
 */

let pipeline: typeof import("./pipeline");
let sync: typeof import("./woo/sync");
let getClient: typeof import("@/db").getClient;

/** A Woo store that answers everything, slowly where it counts. */
function stubWoo(routes: StubRoute[] = []) {
  return installFetchStub([
    ...routes,
    // Order listings: empty page, so a sync completes without inventing data.
    { match: /\/wp-json\/wc\/v3\/orders/, reply: { json: [] } },
    { match: /\/wp-json\/wc\/v3\/products/, reply: { json: [] } },
    { match: /\/wp-json\/wc\/v3\/customers/, reply: { json: [] } },
    { match: /\/wp-json\/wc\/v3/, reply: { json: [] } },
  ]);
}

/** Configure Woo so the pipeline actually attempts a sync. */
async function configureWoo(): Promise<void> {
  const { saveCredentials } = await import("@/lib/settings");
  await saveCredentials({
    wooStoreUrl: "https://store.example.com",
    wooConsumerKey: "ck_test",
    wooConsumerSecret: "cs_test",
  });
}

before(async () => {
  await installTestDb();
  ({ getClient } = await import("@/db"));
  pipeline = await import("./pipeline");
  sync = await import("./woo/sync");
});
after(async () => {
  restoreFetch();
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  restoreFetch();
});

test("the sync is given the pipeline's budget MINUS a reserve for the rebuild", () => {
  const { syncBudgetFor, RECOMPUTE_RESERVE_MS } = pipeline;
  assert.equal(syncBudgetFor(200_000), 200_000 - RECOMPUTE_RESERVE_MS);
  assert.ok(RECOMPUTE_RESERVE_MS > 0, "a reserve of zero is not a reserve — the sync could take everything");
  // A full rebuild of ~33k customers measured 12.5s and materialize follows it.
  assert.ok(RECOMPUTE_RESERVE_MS >= 30_000, "the reserve must actually fit a rebuild, not merely be non-zero");
});

test("an unbudgeted pipeline stays unbudgeted — and never becomes NaN", () => {
  // `Math.max(0, undefined - 60_000)` is NaN, and NaN compares false against
  // every deadline check, which would silently convert "unbounded" into "no
  // limit is ever reached". Manual runs and scripts must pass through untouched.
  const got: number | undefined = pipeline.syncBudgetFor(undefined);
  assert.equal(got, undefined, "no budget in, no budget out");
  assert.ok(!Number.isNaN(got), "and emphatically not NaN");
});

test("a budget smaller than the reserve yields zero, and zero is a real instruction", () => {
  // Not negative (which would compare oddly) and not undefined (which the sync
  // reads as unbounded — the exact inversion that would let a starved sync run
  // forever). Its steps read the budget with `!= null` precisely so that a zero
  // slice does the minimum and hands back a cursor.
  assert.equal(pipeline.syncBudgetFor(10_000), 0);
  assert.equal(pipeline.syncBudgetFor(0), 0);
  assert.notEqual(pipeline.syncBudgetFor(10_000), undefined, "zero must never be mistaken for unbounded");
});

test("the pipeline actually routes the sync's budget through that function", () => {
  // The arithmetic being right is worth nothing if runPipeline stops calling it.
  // Cheaper and more direct than a spy — ES module namespaces are read-only, so
  // the usual mocking trick is unavailable here anyway.
  //
  // The chain has TWO links now that the pipeline iterates the connector
  // registry instead of naming WooCommerce: the pipeline derives the ingest
  // budget, and the Woo connector spends it. Both are asserted, because a break
  // in either one silently restores the unbudgeted sync this file exists for.
  const strip = (f: string) => readFileSync(join(process.cwd(), f), "utf8").replace(/^\s*\/\/.*$/gm, "");

  const src = strip("src/lib/pipeline.ts");
  assert.match(
    src,
    /ingestBudget\s*=\s*syncBudgetFor\(/,
    "the ingest budget must still come from syncBudgetFor — the scan must not go blind",
  );
  assert.match(src, /pull\(\{[^}]*budgetMs[^}]*\}\)/, "and it must be handed to each source's pull()");

  const defs = strip("src/lib/connectors/connector-defs.ts");
  const call = /runSync\(\{[^}]*\}\)/.exec(defs);
  assert.ok(call, "expected the WooCommerce connector to call runSync — the scan must not go blind");
  assert.match(call[0], /budgetMs/, "and to spend the budget it was given, not ignore it");
});

test("THE INVARIANT: a slow store still ends with a rebuilt set of figures", async () => {
  // Every page of the Woo listing takes real time here. The incident's shape:
  // the store is not broken, it is merely slower than the function is allowed to
  // live. Nothing throws; the work simply does not finish.
  stubWoo([{ match: /\/wp-json\/wc\/v3\/orders/, reply: { json: [] }, delayMs: 120 }]);
  await configureWoo();

  const result = await pipeline.runPipeline({ type: "incremental", trigger: "scheduled", budgetMs: 90_000 });

  assert.equal(result.recompute.status, "success", "the rebuild must happen even when the sync was slow");
  const { rows } = await getClient().query<{ n: number }>(
    `SELECT count(*)::int AS n FROM sync_state WHERE entity = 'recompute' AND last_synced_at IS NOT NULL`,
  );
  assert.equal(Number(rows[0].n), 1, "and it must leave the record of success the watchdog reads");
});

test("a failed sync stops the rebuild, because half-written orders are worse than yesterday's figures", async () => {
  // The other half of the contract, and the reason the invariant above cannot
  // simply be "always recompute". runRecompute deletes customer_metrics before
  // rebuilding, with no transaction available on neon-http.
  installFetchStub([{ match: /\/wp-json\/wc\/v3\/orders/, reply: { status: 500, text: "upstream is down" } }]);
  await configureWoo();

  const result = await pipeline.runPipeline({ type: "incremental", trigger: "scheduled", budgetMs: 90_000 });
  // The store result now arrives as its registry entry rather than a single
  // `sync` field, since the pipeline pulls every configured source.
  const woo = result.ingest.find((i) => i.id === "woocommerce");
  assert.notEqual(woo?.status, "success");
  assert.equal(result.recompute.status, "skipped");
  assert.ok(
    result.skipped.some((s) => s.includes("recompute")),
    "and it says why, rather than silently producing nothing",
  );
});

test("REGRESSION: an aborted reconcile marks nothing and does not claim to be done", async () => {
  // The trap itself. A sweep that runs out of budget must abort having marked
  // NO order deleted — a partial remote id-set makes every order it never
  // reached look deleted — and must NOT stamp its watermark, or it would skip
  // the check for a day on the strength of a pass that never happened.
  const { getDb } = await import("@/db");
  const db = await getDb();
  await getClient().query(
    `INSERT INTO woo_orders (id, status, total, date_created, email_normalized)
     VALUES (9001, 'processing', 100, now(), 'a@example.com'), (9002, 'completed', 200, now(), 'b@example.com')`,
  );
  // A store slow enough that the very first page blows a 50ms budget.
  stubWoo([{ match: /\/wp-json\/wc\/v3\/orders/, reply: { json: [{ id: 9001 }] }, delayMs: 200 }]);

  const rec = await sync.reconcileDeletedOrders(db, { budgetMs: 50 });

  assert.equal(rec.aborted, true, "out of time");
  assert.equal(rec.marked, 0, "AND IT MARKED NOTHING — a partial id-set must never delete anything");

  const { rows } = await getClient().query<{ n: number }>(
    `SELECT count(*)::int AS n FROM woo_orders WHERE status = 'trash' OR status = 'deleted'`,
  );
  assert.equal(Number(rows[0].n), 0, "both live orders survive an aborted sweep");
});

test("REGRESSION: and an aborted sweep does not stamp its watermark", () => {
  // The second half of the trap, and the half that made it permanent. Marking
  // nothing is safe; recording the pass as DONE on the strength of a run that
  // never finished would skip the real check for a day on no evidence at all.
  // Asserted at the call site because that is where the decision lives.
  const src = readFileSync(join(process.cwd(), "src/lib/woo/sync/runner.ts"), "utf8").replace(/^\s*\/\/.*$/gm, "");
  // CALL sites only. The first version of this matched `markReconcileRun(`
  // anywhere and so matched the function's own declaration, where there is
  // obviously no abort check — a test that could never pass, which is the exact
  // failure mode three audit checks had. It was caught only by re-running it
  // against known-good code after a deliberate break; a check that has never
  // been observed passing AND failing has not been checked.
  const marks = [...src.matchAll(/await markReconcileRun\(/g)];
  assert.equal(marks.length, 1, "expected exactly one watermark call site — the scan must not go blind");
  for (const m of marks) {
    const line = src.slice(src.lastIndexOf("\n", m.index) + 1, src.indexOf("\n", m.index));
    assert.match(line, /!\w+\.aborted/, `watermark stamped unconditionally: ${line.trim()}`);
  }
});
