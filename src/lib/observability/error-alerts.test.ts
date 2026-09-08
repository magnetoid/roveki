import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Phase 3 of the observability program: the alert stage. A NEW error
 * fingerprint pings active admins (bell); repeats fold silently; a storm of
 * new fingerprints is throttled to one alert per 10 minutes (fatal bypasses);
 * and the hourly spike watchdog alerts once when distinct-active-error breadth
 * jumps.
 */

let errorLog: typeof import("./error-log");
let alerts: typeof import("./error-alerts");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let getClient: typeof import("@/db").getClient;

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  errorLog = await import("./error-log");
  alerts = await import("./error-alerts");
  ({ getClient } = await import("@/db"));
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await db.insert(schema.users).values([
    { id: 1, email: "admin@x.com", emailNormalized: "admin@x.com", passwordHash: "x", role: "admin", active: true },
    { id: 2, email: "old@x.com", emailNormalized: "old@x.com", passwordHash: "x", role: "admin", active: false },
    { id: 3, email: "rep@x.com", emailNormalized: "rep@x.com", passwordHash: "x", role: "sales", active: true },
  ]);
});

const notifRows = async () =>
  (await getClient().query(`SELECT user_id, type, title FROM notifications ORDER BY id`)).rows as {
    user_id: number;
    type: string;
    title: string;
  }[];

test("a NEW fingerprint alerts active admins only; repeats stay silent", async () => {
  await errorLog.logError({ source: "server", message: "first-ever failure" });

  let rows = await notifRows();
  assert.equal(rows.length, 1, "exactly one bell row (one active admin)");
  assert.equal(rows[0].user_id, 1, "the ACTIVE admin — not the deactivated one, not sales");
  assert.equal(rows[0].type, "error_new");

  await errorLog.logError({ source: "server", message: "first-ever failure" });
  rows = await notifRows();
  assert.equal(rows.length, 1, "the fold did not re-alert");
});

test("new-fingerprint alerts are throttled; fatal bypasses the throttle", async () => {
  await errorLog.logError({ source: "server", message: "storm error A" });
  await errorLog.logError({ source: "server", message: "storm error B" }); // distinct fingerprint, inside 10min
  let rows = await notifRows();
  assert.equal(rows.length, 1, "second new fingerprint within the window was throttled");

  await errorLog.logError({ source: "server", message: "process crashed hard", level: "fatal" });
  rows = await notifRows();
  assert.equal(rows.length, 2, "fatal bypasses the throttle");
  assert.equal(rows[1].type, "error_fatal");
});

test("spike watchdog alerts once when distinct active errors jump", async () => {
  // Quiet baseline: nothing active → no spike.
  let r = await alerts.checkErrorSpike();
  assert.equal(r.spiked, false, "empty log is not a spike");

  // 6 distinct fingerprints active now (breadth ≥ SPIKE_MIN_ACTIVE, prev hour 0).
  for (let i = 0; i < 6; i++) {
    await getClient().query(
      `INSERT INTO error_logs (fingerprint, source, message, last_seen_at) VALUES ($1, 'server', $2, now())`,
      [`fp-spike-${i}`, `spike error ${i}`],
    );
  }
  const before = (await notifRows()).length;
  r = await alerts.checkErrorSpike();
  assert.equal(r.spiked, true);
  assert.equal(r.active, 6);
  let rows = await notifRows();
  assert.equal(rows.length, before + 1, "one spike alert to the active admin");
  assert.equal(rows[rows.length - 1].type, "error_spike");

  // Re-check within the hour: still spiked, but no second alert.
  r = await alerts.checkErrorSpike();
  assert.equal(r.spiked, true);
  rows = await notifRows();
  assert.equal(rows.length, before + 1, "hourly dedupe held");
});
