import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * logError must enrich each captured error from the ambient request context:
 * the proxy-stamped correlation id lands in meta.requestId and blank
 * userId/page/method fill from the context — so every capture path (console
 * patch, route tails, onRequestError) gets correlation for free, and a 500's
 * requestId (returned to the user by handleApiError) matches its stored row.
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

test("logError fills requestId/userId/page/method from the request context", async () => {
  await ctx.runWithRequestContext(
    { requestId: "cafe00112233", userId: 9, path: "/api/deals", method: "POST" },
    async () => {
      await errorLog.logError({ source: "server", message: "deal create exploded" });
    },
  );

  const { rows } = await getClient().query(
    `SELECT meta, user_id, page, method FROM error_logs WHERE message = $1`,
    ["deal create exploded"],
  );
  assert.equal(rows.length, 1, "captured");
  const r = rows[0] as { meta: { requestId?: string } | null; user_id: number | null; page: string | null; method: string | null };
  assert.equal(r.meta?.requestId, "cafe00112233", "correlation id stored with the error");
  assert.equal(r.user_id, 9, "userId adopted from context");
  assert.equal(r.page, "/api/deals", "page adopted from context");
  assert.equal(r.method, "POST", "method adopted from context");
});

test("explicit report fields always win over the ambient context", async () => {
  await ctx.runWithRequestContext({ requestId: "cafe00112233", userId: 9, path: "/ctx" }, async () => {
    await errorLog.logError({ source: "client", message: "explicit wins", userId: 4, page: "/explicit" });
  });

  const { rows } = await getClient().query(`SELECT user_id, page FROM error_logs WHERE message = $1`, [
    "explicit wins",
  ]);
  assert.equal((rows[0] as { user_id: number }).user_id, 4);
  assert.equal((rows[0] as { page: string }).page, "/explicit");
});

test("a client error does NOT adopt the report-handler's request id / path / method", async () => {
  // The browser posts client errors to /api/errors/report; that POST's context
  // (id/path/method) describes the report handler, not the failure. Adopting it
  // would mis-correlate the row. Only the authenticated user id is genuinely the
  // same and should carry over.
  await ctx.runWithRequestContext(
    { requestId: "beef11223344", userId: 7, path: "/api/errors/report", method: "POST" },
    async () => {
      await errorLog.logError({ source: "client", message: "browser blew up", page: "/dashboard" });
    },
  );

  const { rows } = await getClient().query(
    `SELECT meta, user_id, page, method FROM error_logs WHERE message = $1`,
    ["browser blew up"],
  );
  assert.equal(rows.length, 1, "captured");
  const r = rows[0] as { meta: { requestId?: string } | null; user_id: number | null; page: string | null; method: string | null };
  assert.equal(r.meta?.requestId ?? null, null, "report-handler request id NOT adopted for a client error");
  assert.equal(r.page, "/dashboard", "the browser's own page is kept, not the report endpoint");
  assert.equal(r.method ?? null, null, "the report POST's method NOT adopted");
  assert.equal(r.user_id, 7, "authenticated user id still carries over");
});

test("outside any request context logError still works (no enrichment)", async () => {
  await errorLog.logError({ source: "cron", message: "bare capture" });
  const { rows } = await getClient().query(`SELECT meta, user_id FROM error_logs WHERE message = $1`, [
    "bare capture",
  ]);
  assert.equal(rows.length, 1);
  assert.equal((rows[0] as { user_id: number | null }).user_id, null);
});
