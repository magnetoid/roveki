import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch } from "@/lib/test/fetch-stub";

/**
 * CHARACTERIZATION of the Omnisend pull orchestrator: sync_runs status
 * transitions (success / error), step isolation (one failing step never sinks
 * the run row), read-only traffic (GET only — ADR 0021's structural rule made
 * executable), and the stale-"running" self-heal that closes the
 * stuck-spinner window the 2026-07-17 audit flagged.
 */

let pull: typeof import("@/lib/omnisend/pull");
let settings: typeof import("@/lib/settings");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  settings = await import("@/lib/settings");
  pull = await import("@/lib/omnisend/pull");
});
after(async () => {
  restoreFetch();
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({ omnisendApiKey: "test-key" });
});

test("clean pull: empty API pages => status success, GET-only traffic", async () => {
  const stub = installFetchStub([
    { match: /api\.omnisend\.com/, reply: { json: { contacts: [], campaigns: [], paging: {} } } },
  ]);
  const result = await pull.runOmnisendPull();
  assert.deepEqual(result.errors, []);
  assert.ok(stub.calls.length >= 1, "the pull actually hit the API");
  for (const c of stub.calls) {
    assert.equal(c.method, "GET", `pull must be read-only, saw ${c.method} ${c.url}`);
  }
  const runs = await db.select().from(schema.syncRuns);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].status, "success");
  assert.ok(runs[0].finishedAt, "finishedAt stamped");
});

test("HTTP steps failing => step isolation holds, run lands as partial (gap-fill is local-only)", async () => {
  // 401s are not retried by fetchWithRetry, so each failing step fails fast.
  installFetchStub([{ match: /api\.omnisend\.com/, reply: { status: 401, json: { error: "nope" } } }]);
  const result = await pull.runOmnisendPull();
  assert.ok(result.errors.length >= 3, `each HTTP step captured its own failure: ${result.errors.join("; ")}`);
  // CHARACTERIZED: gapFill reads the LOCAL omnisend cache (no HTTP), so it
  // succeeds even when the API is down => ranSomething => "partial", not
  // "error". The row always lands finished — never stuck "running".
  assert.deepEqual(result.gapFill, { phone: 0, location: 0 });
  const runs = await db.select().from(schema.syncRuns);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].status, "partial");
  assert.ok(runs[0].finishedAt);
});

test("STALE SELF-HEAL: a dead 'running' row is marked errored by the next pull", async () => {
  installFetchStub([
    { match: /api\.omnisend\.com/, reply: { json: { contacts: [], campaigns: [], paging: {} } } },
  ]);
  // A run that died 20 minutes ago (instance killed / double-failure window).
  await db.insert(schema.syncRuns).values({
    type: "omnisend",
    status: "running",
    trigger: "scheduled",
    startedAt: new Date(Date.now() - 20 * 60_000),
  });
  // A FRESH running row (concurrent instance) must NOT be touched.
  await db.insert(schema.syncRuns).values({
    type: "omnisend",
    status: "running",
    trigger: "scheduled",
    startedAt: new Date(),
  });

  await pull.runOmnisendPull();

  const runs = await db.select().from(schema.syncRuns);
  assert.equal(runs.length, 3);
  const stale = runs.find((r) => r.error?.includes("stale"));
  assert.ok(stale, "the dead row was healed");
  assert.equal(stale.status, "error");
  const fresh = runs.filter((r) => r.status === "running");
  assert.equal(fresh.length, 1, "the fresh concurrent row is untouched");
});
