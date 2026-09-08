import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import pkg from "../../../package.json";

/**
 * Phase 2 of the observability program: release tracking + breadcrumbs on the
 * error log. Every push bumps the app version (ADR 0018), so `firstRelease`
 * pins the release that introduced a defect (never overwritten on repeats)
 * while `lastRelease` follows the latest occurrence — "fixed in X, back in Y"
 * is visible at a glance. Breadcrumbs are sanitized (bounded, typed) and the
 * correlation id is promoted to a real column.
 */

let errorLog: typeof import("./error-log");
let ctx: typeof import("./context");
let getClient: typeof import("@/db").getClient;

before(async () => {
  await installTestDb();
  errorLog = await import("./error-log");
  ctx = await import("./context");
  ({ getClient } = await import("@/db"));
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("first occurrence stamps first/last release + requestId column", async () => {
  await ctx.runWithRequestContext({ requestId: "feed00000001" }, async () => {
    await errorLog.logError({ source: "server", message: "release stamp test" });
  });
  const { rows } = await getClient().query(
    `SELECT first_release, last_release, request_id FROM error_logs WHERE message = $1`,
    ["release stamp test"],
  );
  const r = rows[0] as { first_release: string; last_release: string; request_id: string };
  assert.equal(r.first_release, pkg.version);
  assert.equal(r.last_release, pkg.version);
  assert.equal(r.request_id, "feed00000001");
});

test("a repeat updates lastRelease but never rewrites firstRelease", async () => {
  await errorLog.logError({ source: "server", message: "regression tracker" });
  // Simulate the row having been born on an older release.
  await getClient().query(`UPDATE error_logs SET first_release = '0.0.1', last_release = '0.0.1' WHERE message = $1`, [
    "regression tracker",
  ]);

  await errorLog.logError({ source: "server", message: "regression tracker" });

  const { rows } = await getClient().query(
    `SELECT first_release, last_release, count FROM error_logs WHERE message = $1`,
    ["regression tracker"],
  );
  assert.equal(rows.length, 1, "still one folded row");
  const r = rows[0] as { first_release: string; last_release: string; count: number };
  assert.equal(r.first_release, "0.0.1", "origin release pinned");
  assert.equal(r.last_release, pkg.version, "latest occurrence release updated");
  assert.equal(Number(r.count), 2);
});

test("breadcrumbs are sanitized (capped at 20, junk dropped, strings truncated) and stored", async () => {
  const junk: unknown[] = [
    { t: 1, type: "nav", msg: "/dashboard" },
    { t: 2, type: "click", msg: "Save" },
    { t: "bad", type: "fetch", msg: "500 POST /api/x" }, // bad t → coerced to 0
    { nope: true }, // no type/msg → dropped
    "not an object", // dropped
    { t: 3, type: "x".repeat(50), msg: "y".repeat(500) }, // truncated
  ];
  for (let i = 0; i < 30; i++) junk.push({ t: 100 + i, type: "nav", msg: `/page-${i}` });

  await errorLog.logError({ source: "client", message: "crumb test", breadcrumbs: junk });

  const { rows } = await getClient().query(`SELECT breadcrumbs FROM error_logs WHERE message = $1`, ["crumb test"]);
  const crumbs = (rows[0] as { breadcrumbs: { t: number; type: string; msg: string }[] }).breadcrumbs;
  assert.ok(Array.isArray(crumbs), "stored as an array");
  assert.ok(crumbs.length <= 20, `capped (got ${crumbs.length})`);
  for (const c of crumbs) {
    assert.equal(typeof c.t, "number");
    assert.ok(c.type.length <= 16, "type truncated");
    assert.ok(c.msg.length <= 200, "msg truncated");
  }
  assert.equal(crumbs[crumbs.length - 1].msg, "/page-29", "kept the LAST 20 (most recent trail)");
});

test("a sparser repeat never blanks stored breadcrumbs", async () => {
  await errorLog.logError({
    source: "client",
    message: "sticky crumbs",
    breadcrumbs: [{ t: 1, type: "nav", msg: "/a" }],
  });
  await errorLog.logError({ source: "client", message: "sticky crumbs" }); // no crumbs this time

  const { rows } = await getClient().query(`SELECT breadcrumbs, count FROM error_logs WHERE message = $1`, [
    "sticky crumbs",
  ]);
  const r = rows[0] as { breadcrumbs: unknown[] | null; count: number };
  assert.equal(Number(r.count), 2);
  assert.ok(Array.isArray(r.breadcrumbs) && r.breadcrumbs.length === 1, "original trail kept");
});
