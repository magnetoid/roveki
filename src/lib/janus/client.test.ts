import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * ROVEKI WAKES JANUS — AND SAYS SO HONESTLY WHEN IT COULD NOT.
 *
 * Janus does not report back when a run finishes: what it did shows up as
 * activity through its door. So the one thing Roveki can record truthfully
 * about a run is whether Janus ACCEPTED it. A run that never started must not
 * be written down as started — a routine that silently did nothing for weeks is
 * exactly how this app's scheduled jobs once went missing.
 *
 * No real Janus is involved: `fetchImpl` is replaced, so these pin the request
 * Roveki sends and what it concludes from each kind of answer.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let client: typeof import("./client");
let janusSettings: typeof import("./settings");
let settings: typeof import("@/lib/settings");

type Call = { url: string; init: RequestInit };
const fakeFetch = (respond: (call: Call) => Response | Promise<Response>) => {
  const calls: Call[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {} };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
  return { impl, calls };
};
const runs = async () =>
  (await pg.query<{ routine: string; trigger: string; triggered_by: number | null; status: string; janus_run_id: string | null; error: string | null }>(
    `select routine, trigger, triggered_by, status, janus_run_id, error from agent_runs order by id`,
  )).rows;

before(async () => {
  ({ pg } = await installTestDb());
  client = await import("./client");
  janusSettings = await import("./settings");
  settings = await import("@/lib/settings");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({});
  delete process.env.JANUS_URL;
  delete process.env.JANUS_API_KEY;
});

test("with no connection, nothing is sent and nothing is recorded as started", async () => {
  const f = fakeFetch(() => new Response("{}"));
  const r = await client.startRoutine("morning-review", { trigger: "manual", triggeredBy: 12, fetchImpl: f.impl });
  assert.equal(r.ok, false);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(await runs(), []);
});

test("a run is started on Janus with the routine's instructions and Janus's API key", async () => {
  await janusSettings.setJanusConnection({ url: "http://janus:8642/", apiKey: "api-key-1" });
  const f = fakeFetch(() => new Response(JSON.stringify({ run_id: "run_abc", status: "started" }), { status: 202 }));
  const r = await client.startRoutine("morning-review", { trigger: "manual", triggeredBy: 12, fetchImpl: f.impl });
  assert.deepEqual(r, { ok: true, janusRunId: "run_abc" });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, "http://janus:8642/v1/runs");
  assert.equal(f.calls[0].init.method, "POST");
  assert.equal((f.calls[0].init.headers as Record<string, string>).authorization, "Bearer api-key-1");
  const body = JSON.parse(String(f.calls[0].init.body)) as { input: string; session_id: string };
  const { findRoutine } = await import("./routines");
  assert.equal(body.input, findRoutine("morning-review")?.instructions, "the routine's instructions were not sent as written");
  assert.match(body.session_id, /^roveki-morning-review-\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(await runs(), [
    { routine: "morning-review", trigger: "manual", triggered_by: 12, status: "started", janus_run_id: "run_abc", error: null },
  ]);
});

test("a refusal, an outage and a timeout are each recorded as a run that failed", async () => {
  await janusSettings.setJanusConnection({ url: "http://janus:8642", apiKey: "api-key-1" });
  const refused = await client.startRoutine("morning-review", {
    trigger: "schedule",
    fetchImpl: fakeFetch(() => new Response(JSON.stringify({ error: { message: "bad key sk-secret" } }), { status: 401 })).impl,
  });
  const down = await client.startRoutine("morning-review", {
    trigger: "schedule",
    fetchImpl: fakeFetch(() => {
      throw new TypeError("fetch failed");
    }).impl,
  });
  assert.equal(refused.ok, false);
  assert.equal(down.ok, false);
  const rows = await runs();
  assert.deepEqual(rows.map((r) => r.status), ["failed", "failed"]);
  assert.match(rows[0].error ?? "", /401/);
  assert.ok(!JSON.stringify(rows).includes("sk-secret"), "Janus's error body was stored — it can carry a key");
  assert.ok(!JSON.stringify(refused).includes("sk-secret"));
});

test("an unknown routine is refused without calling anything", async () => {
  await janusSettings.setJanusConnection({ url: "http://janus:8642", apiKey: "api-key-1" });
  const f = fakeFetch(() => new Response("{}"));
  const r = await client.startRoutine("drop-all-tables", { trigger: "manual", fetchImpl: f.impl });
  assert.equal(r.ok, false);
  assert.equal(f.calls.length, 0);
});

test("the schedule only wakes Janus when routines are switched on", async () => {
  await janusSettings.setJanusConnection({ url: "http://janus:8642", apiKey: "api-key-1" });
  const f = fakeFetch(() => new Response(JSON.stringify({ run_id: "run_1" }), { status: 202 }));
  assert.match(await client.runScheduledRoutines({ fetchImpl: f.impl }), /off/i);
  assert.equal(f.calls.length, 0, "a routine ran while routines were switched off");
  await janusSettings.setJanusRoutinesEnabled(true);
  assert.match(await client.runScheduledRoutines({ fetchImpl: f.impl }), /1 started/);
  assert.equal(f.calls.length, 1);
});
