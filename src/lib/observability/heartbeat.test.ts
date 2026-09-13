import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { JOBS, OVERDUE_FACTOR, classify, jobSpec, type JobSpec } from "./heartbeat";
import { buildJobs } from "@/lib/runtime/scheduler";
import { join } from "node:path";

/**
 * "Should this have run by now?" — the question nothing asked for the seven days
 * every customer figure in the app was frozen.
 *
 * The failure mode being defended against is specific and nasty: when the
 * platform kills a serverless function at its time limit it raises nothing
 * catchable. No throw, no log, no `finally`. Every error-driven alarm in the app
 * is structurally blind to it. The ONLY evidence such a run leaves behind is a
 * success that did not arrive — so these tests are about absence, and about
 * absence ageing into an alarm rather than into silence.
 */

const HOUR = 3600;

/* ------------------------------------------------------------------ */
/* The registry cannot silently miss a job                             */
/* ------------------------------------------------------------------ */

test("every scheduled job is registered, and every registered job is really scheduled", () => {
  // The OLD dashboard covered two of five crons and rendered a permanent "—"
  // for the rest, because coverage was a hand-maintained list nobody revisited.
  // Adding a job and forgetting to register it now fails the build instead of
  // quietly creating work that nothing watches.
  //
  // The source of truth used to be vercel.json. It is now the in-process
  // scheduler, which is what actually runs these jobs — a stronger check, since
  // it compares the health screen against the code rather than against a
  // platform config file that could itself be stale.
  const scheduled = buildJobs().filter((j) => j.key.startsWith("/api/cron"));

  // A scan that finds nothing passes while checking nothing. Five jobs exist.
  assert.ok(scheduled.length >= 5, `expected to read the job list, found ${scheduled.length}`);

  const running = new Set(scheduled.map((j) => j.key));
  const registered = new Set(JOBS.map((j) => j.path));
  assert.deepEqual(
    scheduled.filter((j) => !registered.has(j.key)).map((j) => j.key),
    [],
    "scheduled but not in JOBS — it would run unmonitored",
  );
  assert.deepEqual(
    JOBS.filter((j) => !running.has(j.path)).map((j) => j.path),
    [],
    "in JOBS but not scheduled — the health screen would report on a job that never runs",
  );

  // The schedule shown to an admin must be the schedule that actually fires.
  for (const j of scheduled) {
    assert.equal(jobSpec(j.key)?.schedule, j.cron, `${j.key}: schedule drifted from the scheduler`);
  }
});

test("each job's stated interval matches its cron expression", () => {
  // `everySeconds` is stated by hand rather than parsed, so it is checked here
  // against the shapes actually in use. A wrong interval is a silently wrong
  // overdue threshold — the alarm would still exist and still be useless.
  const expected = (schedule: string): number | null => {
    const m = /^\*\/(\d+) \* \* \* \*$/.exec(schedule);
    if (m) return Number(m[1]) * 60;
    if (/^\d+ \*\/(\d+) \* \* \*$/.test(schedule)) return Number(/^\d+ \*\/(\d+)/.exec(schedule)![1]) * HOUR;
    // An explicit hour list — "30 3,9,15,21 * * *" — is the other way to say
    // "every N hours", used where a job is offset to avoid colliding with
    // another. Evenly spaced by construction; the gap is the interval.
    const list = /^\d+ (\d+(?:,\d+)+) \* \* \*$/.exec(schedule);
    if (list) {
      const hours = list[1].split(",").map(Number);
      const gaps = hours.slice(1).map((h, i) => h - hours[i]);
      const wrap = 24 - hours[hours.length - 1] + hours[0];
      return new Set([...gaps, wrap]).size === 1 ? gaps[0] * HOUR : null;
    }
    if (/^\d+ \d+ \* \* \*$/.test(schedule)) return 24 * HOUR;
    return null;
  };
  let checked = 0;
  for (const j of JOBS) {
    const want = expected(j.schedule);
    if (want == null) continue;
    checked++;
    assert.equal(j.everySeconds, want, `${j.path} (${j.schedule})`);
  }
  assert.equal(checked, JOBS.length, "every schedule shape must be understood, not skipped");
});

test("every job can be named in a sentence and says what it takes down with it", () => {
  // The health screen narrates a failure ("the nightly pipeline has not
  // completed. Until it does, Analytics, AI Insights and Store Pulse are …"),
  // and that sentence is assembled from these two fields. A job registered
  // without them would render a verdict that names nothing and warns about
  // nothing — which is the hardcoded sentence this replaced.
  for (const j of JOBS) {
    assert.match(j.label, /^[a-z]/, `${j.path}: label must start lower-case so it reads mid-clause`);
    assert.ok(!j.label.includes("/"), `${j.path}: label must be prose, not the cron path`);
    assert.ok(j.affects.length > 0, `${j.path}: a job nothing depends on should not be scheduled`);
    for (const a of j.affects) assert.ok(a.trim().length > 0, `${j.path}: blank blast-radius entry`);
  }
  // Distinct labels, or the verdict would name the same thing twice.
  assert.equal(new Set(JOBS.map((j) => j.label)).size, JOBS.length, "two jobs share a label");
});

test("every cron route records a heartbeat", () => {
  // The registry can be complete while a route forgets to call withHeartbeat —
  // which looks exactly like a job that stopped running. Scanned rather than
  // trusted, with a floor so a broken matcher fails loudly instead of passing.
  const dir = join(process.cwd(), "src/app/api/cron");
  const routes: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      const full = join(d, e);
      if (statSync(full).isDirectory()) walk(full);
      else if (e === "route.ts") routes.push(full);
    }
  };
  walk(dir);
  assert.ok(routes.length >= 5, `expected to find the cron routes, found ${routes.length}`);

  const missing = routes.filter((f) => !/withHeartbeat\s*\(/.test(readFileSync(f, "utf8")));
  assert.deepEqual(
    missing.map((f) => f.replace(`${process.cwd()}/`, "")),
    [],
    "cron routes that record no heartbeat — they are invisible to the overdue watchdog",
  );
});

/* ------------------------------------------------------------------ */
/* Classification — the rules, without a database                      */
/* ------------------------------------------------------------------ */

const daily: JobSpec = {
  path: "/x", schedule: "0 2 * * *", what: "", everySeconds: 24 * HOUR,
  label: "the daily job", affects: ["something"],
};
const fast: JobSpec = {
  path: "/y", schedule: "*/5 * * * *", what: "", everySeconds: 300,
  label: "the fast job", affects: ["something else"],
};

test("a job that succeeded on schedule is healthy", () => {
  const r = classify(daily, { lastSuccessAt: "2026-08-07T02:00:00Z", consecutiveFailures: 0, staleSeconds: 3 * HOUR });
  assert.deepEqual(r, { overdue: false, status: "ok" });
});

test("THE INCIDENT: a job that has not succeeded for a week is overdue", () => {
  // Six nights of being killed at the platform time limit. Nothing threw,
  // nothing logged, `sync_runs` showed a row from that very morning, and the
  // admin page read healthy. The only true signal is this one.
  const r = classify(daily, { lastSuccessAt: "2026-07-31T02:00:00Z", consecutiveFailures: 0, staleSeconds: 7 * 24 * HOUR });
  assert.deepEqual(r, { overdue: true, status: "late" });
});

test("ABSENCE AGES INTO AN ALARM: never having succeeded is not a free pass", () => {
  // The trap this module exists to avoid. `pendingSince ? … : 0` read a missing
  // marker as "perfectly fresh" for seven days. A job with no success at all is
  // the MOST broken state, so it must go overdue on the same schedule as one
  // that stopped — measured from when its row appeared.
  const fresh = classify(daily, { lastSuccessAt: null, consecutiveFailures: 0, staleSeconds: 60 });
  assert.deepEqual(fresh, { overdue: false, status: "never" }, "just deployed — not yet an alarm");

  const aged = classify(daily, { lastSuccessAt: null, consecutiveFailures: 0, staleSeconds: 3 * 24 * HOUR });
  assert.equal(aged.overdue, true, "three days without ever completing IS an alarm");
  assert.equal(aged.status, "never", "…and it says which kind of broken it is");
});

test("a job that runs and throws is reported now, not after the grace window", () => {
  // "Did it run" and "did it work" are different questions. A job failing every
  // five minutes has a recent start and a recent-ish success; only the failure
  // counter tells the truth about it.
  const r = classify(fast, { lastSuccessAt: "2026-08-07T09:00:00Z", consecutiveFailures: 4, staleSeconds: 120 });
  assert.deepEqual(r, { overdue: false, status: "failing" }, "inside its window, still broken");
});

test("the grace window is one missed run plus a half, on both sides of the line", () => {
  const under = classify(fast, { lastSuccessAt: "x", consecutiveFailures: 0, staleSeconds: 300 * OVERDUE_FACTOR - 1 });
  const over = classify(fast, { lastSuccessAt: "x", consecutiveFailures: 0, staleSeconds: 300 * OVERDUE_FACTOR + 1 });
  assert.equal(under.overdue, false, "a tick that is merely late is not an outage");
  assert.equal(over.overdue, true);
  assert.ok(OVERDUE_FACTOR > 1, "a factor ≤ 1 would fire on a job that is simply mid-run");
});

/* ------------------------------------------------------------------ */
/* Recording — against a real database                                 */
/* ------------------------------------------------------------------ */

let hb: typeof import("./heartbeat");
let getClient: typeof import("@/db").getClient;

interface Row {
  last_started_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  consecutive_failures: number;
}

const readRow = async (job = "/api/cron"): Promise<Row> =>
  (await getClient().query<Row>(`SELECT * FROM job_heartbeats WHERE job = $1`, [job])).rows[0];

before(async () => {
  await installTestDb();
  ({ getClient } = await import("@/db"));
  hb = await import("./heartbeat");
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("a successful run records a success and clears the failure count", async () => {
  await getClient().query(
    `INSERT INTO job_heartbeats (job, expected_every_seconds, consecutive_failures, last_error)
     VALUES ('/api/cron', 86400, 3, 'previous boom')`,
  );
  const r = await hb.withHeartbeat("/api/cron", async () => "done");
  assert.equal(r, "done", "the wrapper returns the work's own result");

  const row = await readRow();
  assert.ok(row.last_success_at, "success recorded");
  assert.ok(row.last_started_at, "and the start, so a run in flight is distinguishable");
  assert.equal(row.consecutive_failures, 0, "a success clears the streak");
  assert.equal(row.last_error, null, "and the stale error message");
});

test("a throwing run records the failure, counts it, and re-throws", async () => {
  await assert.rejects(
    () => hb.withHeartbeat("/api/cron", async () => { throw new Error("woo timed out"); }),
    /woo timed out/,
    "the wrapper must never swallow the error it is recording",
  );
  const row = await readRow();
  assert.equal(row.last_success_at, null);
  assert.equal(row.consecutive_failures, 1);
  assert.match(row.last_error ?? "", /woo timed out/);

  await assert.rejects(() => hb.withHeartbeat("/api/cron", async () => { throw new Error("again"); }));
  const row2 = await readRow();
  assert.equal(row2.consecutive_failures, 2, "consecutive failures accumulate");
});

test("A HANDLER THAT SWALLOWS ITS OWN ERROR MUST NOT RECORD SUCCESS", async () => {
  // The cron routes isolate every step in its own try/catch so one failure can't
  // skip the rest — which is right, and which means they return 200 even when
  // the pipeline died. Recording that as a healthy beat would rebuild the exact
  // blind spot this whole module exists to remove. So the caller declares it.
  const result = await hb.withHeartbeat(
    "/api/cron",
    async () => ({ ok: false, pipelineError: "recompute never ran" }),
    { failure: (r) => r.pipelineError },
  );
  assert.equal(result.ok, false, "the handler still gets its result back");

  const row = await readRow();
  assert.equal(row.last_success_at, null, "a night with no recompute is NOT a success");
  assert.equal(row.consecutive_failures, 1);
  assert.match(row.last_error ?? "", /recompute never ran/);
});

test("overdueJobs finds the stopped job and leaves the healthy ones alone", async () => {
  await hb.ensureJobRows();
  // Every job succeeded a minute ago…
  await getClient().query(`UPDATE job_heartbeats SET last_success_at = now() - interval '1 minute'`);
  assert.deepEqual(await hb.overdueJobs(), [], "a healthy install raises nothing");

  // …then the nightly pipeline stops. Two days is well past 24h × 1.5.
  await getClient().query(
    `UPDATE job_heartbeats SET last_success_at = now() - interval '2 days' WHERE job = '/api/cron'`,
  );
  const late = await hb.overdueJobs();
  assert.deepEqual(late.map((j) => j.path), ["/api/cron"]);
  assert.equal(late[0].status, "late");
  assert.ok(late[0].staleSeconds > 47 * HOUR, "and it says how long, which is what the alert reads");
});

test("jobHealth lists every registered job even before any of them has run", async () => {
  // A job missing from the table used to mean a blank row that read as "nothing
  // to see". Absence must be visible, and it must be named.
  const health = await hb.jobHealth();
  assert.equal(health.length, JOBS.length);
  assert.deepEqual(health.map((j) => j.path).sort(), JOBS.map((j) => j.path).sort());
  assert.ok(health.every((j) => j.status === "never"), "never run is a state, not a gap");
  assert.ok(health.every((j) => Number.isFinite(j.staleSeconds)), "absence has an age");
});

test("an unregistered job still runs its work rather than failing the cron", async () => {
  // Monitoring must never be the reason a job doesn't happen. The registry test
  // above is what stops this reaching production.
  const r = await hb.withHeartbeat("/api/cron/not-a-real-job", async () => 42);
  assert.equal(r, 42);
});
