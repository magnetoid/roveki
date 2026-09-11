import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Super-Admin usage overview aggregates the append-only audit_log into app-wide
 * activity stats: per-window active users, event totals, top actions and a
 * per-(active)-user breakdown. System rows (user_id null) count toward event
 * totals but never toward top-actions or the per-user table; deactivated users
 * are excluded from the per-user table.
 */

let getUsageOverview: typeof import("./usage").getUsageOverview;
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  ({ getUsageOverview } = await import("./usage"));
});
after(teardownTestDb);
beforeEach(resetTestDb);

const ago = (ms: number) => new Date(Date.now() - ms);
const HOUR = 3600_000;
const DAY = 24 * HOUR;

test("getUsageOverview counts active users, events, top actions and per-user activity", async () => {
  await db.insert(schema.users).values([
    { id: 1, email: "a@x.com", emailNormalized: "a@x.com", passwordHash: "x", name: "Ann", role: "admin", active: true },
    { id: 2, email: "b@x.com", emailNormalized: "b@x.com", passwordHash: "x", name: "Bob", role: "sales", active: true },
    { id: 3, email: "c@x.com", emailNormalized: "c@x.com", passwordHash: "x", name: "Cid", role: "sales", active: false },
  ]);

  await db.insert(schema.auditLog).values([
    // Ann: 3 events just now (today / 7d / 30d), one of them a login. Seeded at
    // ~now (not "hours ago") so they stay inside TODAY's Europe/London day even
    // when the suite runs just after London midnight — `activeToday` filters on
    // `created_at >= london_midnight`, so hour-old rows used to flip to yesterday
    // and fail this assertion between 00:00–03:00 London.
    { userId: 1, action: "auth.login", createdAt: ago(1_000) },
    { userId: 1, action: "customer.update", createdAt: ago(2_000) },
    { userId: 1, action: "note.create", createdAt: ago(3_000) },
    // Bob: 1 event 10 days ago (inside 30d, outside 7d).
    { userId: 2, action: "customer.update", createdAt: ago(10 * DAY) },
    // System row (no user) 2h ago — counts toward totals, not top-actions/per-user.
    { userId: null, action: "cron.sync", createdAt: ago(2 * HOUR) },
  ]);

  const o = await getUsageOverview();

  assert.equal(o.activeToday, 1, "only Ann acted today");
  assert.equal(o.active7d, 1, "only Ann in last 7 days (Bob's was 10d ago)");
  assert.equal(o.active30d, 2, "Ann + Bob in last 30 days");
  assert.equal(o.totalEvents7d, 4, "Ann's 3 + system 1 within 7d");
  assert.equal(o.totalEvents30d, 5, "all 5 rows within 30d");
  assert.equal(o.logins7d, 1, "one auth.login in 7d");

  // Top actions exclude the system row; customer.update leads with 2.
  assert.equal(o.topActions[0]?.action, "customer.update");
  assert.equal(o.topActions[0]?.count, 2);
  assert.ok(!o.topActions.some((a) => a.action === "cron.sync"), "system action excluded from top actions");

  // Per-user: only active users, ordered by 30-day activity (Ann before Bob), Cid excluded.
  assert.deepEqual(o.perUser.map((u) => u.userId), [1, 2]);
  const ann = o.perUser.find((u) => u.userId === 1)!;
  const bob = o.perUser.find((u) => u.userId === 2)!;
  assert.equal(ann.events7d, 3);
  assert.equal(ann.events30d, 3);
  assert.equal(bob.events7d, 0, "Bob had no events in the last 7 days");
  assert.equal(bob.events30d, 1);
  assert.ok(ann.lastActive && bob.lastActive, "last-active timestamps present");
});

test("each daily point carries a machine-readable London day alongside its axis label", async () => {
  await db.insert(schema.users).values([
    { id: 1, email: "a@x.com", emailNormalized: "a@x.com", passwordHash: "x", name: "Ann", role: "admin", active: true },
  ]);
  await db.insert(schema.auditLog).values([
    { userId: 1, action: "note.create", createdAt: ago(1_000) },
    { userId: 1, action: "note.create", createdAt: ago(3 * DAY) },
  ]);

  const { daily } = await getUsageOverview();
  assert.equal(daily.length, 2, "two distinct London days");

  for (const p of daily) {
    // `x` is for the chart axis; `iso` is what the usage narration reasons over
    // to decide which points are weekends. Re-parsing "Aug 09" would be guessing.
    assert.match(p.iso, /^\d{4}-\d{2}-\d{2}$/, "iso is a YYYY-MM-DD London day");
    assert.ok(!Number.isNaN(Date.parse(`${p.iso}T12:00:00Z`)), "iso parses as a date");
  }
  assert.ok(daily[0].iso < daily[1].iso, "points stay in chronological order");
});
