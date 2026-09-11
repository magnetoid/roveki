import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch } from "@/lib/test/fetch-stub";

/**
 * THE INGEST CONTRACT: every configured data source is pulled, independently.
 *
 * The bug this pins down: the pipeline's only data-in step was the WooCommerce
 * sync, gated on `isWooConfigured()`. `runOmnisendPull` — the one function that
 * imports Omnisend subscribers as CRM records — was reachable from exactly one
 * place in the codebase, a manual admin POST to /api/omnisend/sync. It was in
 * neither the pipeline nor the cron.
 *
 * So a workspace connected to Omnisend but NOT to WooCommerce imported nothing,
 * ever, on any schedule. The two Omnisend steps the cron does run are narrower
 * than they look: campaign stats, and `enrichFromOmnisend`, whose own contract
 * is to update "emails that match an existing customer" — and with no store
 * there are no customers, so nothing matches.
 *
 * The invariant, stated plainly: **a source that is configured gets pulled,
 * whether or not any other source is.**
 */

let pipeline: typeof import("./pipeline");
let getClient: typeof import("@/db").getClient;

/** An Omnisend account that answers every read with an empty page. */
function stubOmnisend() {
  return installFetchStub([
    { match: /api\.omnisend\.com\/.*\/contacts/, reply: { json: { contacts: [], paging: {} } } },
    { match: /api\.omnisend\.com\/.*\/campaigns/, reply: { json: { campaigns: [], paging: {} } } },
    { match: /api\.omnisend\.com/, reply: { json: {} } },
  ]);
}

async function configureOmnisendOnly(): Promise<void> {
  const { saveCredentials } = await import("@/lib/settings");
  // Deliberately NO Woo keys — that absence is the whole point of the test.
  await saveCredentials({ omnisendApiKey: "os_test_key" });
}

before(async () => {
  await installTestDb();
  ({ getClient } = await import("@/db"));
  pipeline = await import("./pipeline");
});
after(async () => {
  restoreFetch();
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  restoreFetch();
});

test("Omnisend is pulled when it is the ONLY configured source", async () => {
  stubOmnisend();
  await configureOmnisendOnly();

  const result = await pipeline.runPipeline({ type: "incremental", trigger: "scheduled" });

  // `sync_runs` is the durable record that an Omnisend pull actually happened —
  // checking the returned object alone would pass on a step that reported
  // success without doing anything.
  const { rows } = await getClient().query<{ n: number }>(
    `SELECT count(*)::int AS n FROM sync_runs WHERE type = 'omnisend'`,
  );
  assert.ok(
    Number(rows[0].n) >= 1,
    "a workspace with only Omnisend connected must still import from Omnisend",
  );

  // And the skip list must not claim the whole ingest was skipped.
  assert.ok(
    !result.skipped.some((s) => /omnisend.*not configured/i.test(s)),
    "Omnisend was configured, so it must not be reported as unconfigured",
  );
});

test("a source that is NOT configured is skipped, not failed", async () => {
  stubOmnisend();
  await configureOmnisendOnly();

  const result = await pipeline.runPipeline({ type: "incremental", trigger: "scheduled" });

  // Woo has no keys here. That is a skip — an absent integration is not an error,
  // and must never take the rest of the pipeline down with it.
  assert.ok(
    result.skipped.some((s) => /woo/i.test(s)),
    "an unconfigured WooCommerce must be recorded as skipped",
  );
  assert.equal(result.recompute.status, "success", "the rebuild still runs behind the sources that did pull");
});
