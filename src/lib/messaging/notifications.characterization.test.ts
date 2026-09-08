import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch, type FetchStub } from "@/lib/test/fetch-stub";

/**
 * CHARACTERIZATION of the task-digest cron: a digest goes to the assignee of
 * an overdue task, and — the 2026-07-17 audit's G7 — re-running the tick the
 * SAME DAY must not re-email anyone (cron re-runs happen: manual runs,
 * deploys, platform retries). The idempotency claim is per London day via
 * app_locks.
 */

let notifications: typeof import("@/lib/messaging/notifications");
let settings: typeof import("@/lib/settings");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let stub: FetchStub;

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  settings = await import("@/lib/settings");
  notifications = await import("@/lib/messaging/notifications");
});
after(async () => {
  restoreFetch();
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  stub = installFetchStub([
    { match: /api\.resend\.com\/emails/, reply: { json: { id: "email_1" } } },
  ]);
  await settings.mergeCredentials({ resendApiKey: "re_test", resendFrom: "crm@test.dev" });
  const [user] = await db
    .insert(schema.users)
    .values({
      email: "rep@test.dev",
      emailNormalized: "rep@test.dev",
      name: "Rep",
      role: "sales",
      passwordHash: "x",
    })
    .returning({ id: schema.users.id });
  await db.insert(schema.tasks).values({
    customerKey: "c@x.com",
    title: "Chase the reorder",
    status: "open",
    assignedUserId: user.id,
    dueAt: new Date(Date.now() - 86_400_000), // overdue since yesterday
    createdBy: user.id,
  });
});

test("an overdue task produces one digest email to its assignee", async () => {
  const r = await notifications.runDueDigests();
  assert.equal(r.computed, 1);
  assert.equal(r.sent, 1);
  const sends = stub.calls.filter((c) => /resend\.com\/emails/.test(c.url));
  assert.equal(sends.length, 1);
  const body = sends[0].body as { to: unknown; subject: string };
  assert.ok(JSON.stringify(body.to).includes("rep@test.dev"));
  assert.match(body.subject, /overdue/);
});

test("G7: re-running the tick the same day sends NOTHING again", async () => {
  await notifications.runDueDigests();
  stub.calls.length = 0;
  const r2 = await notifications.runDueDigests();
  assert.equal(r2.sent, 0, "same-day re-run must not re-email");
  assert.equal(stub.calls.length, 0, "zero outgoing mail on the re-run");
});

test("email unconfigured: digests are computed but nothing sends and the day is NOT consumed", async () => {
  await settings.mergeCredentials({ resendApiKey: "", resendFrom: "" });
  const r = await notifications.runDueDigests();
  assert.equal(r.computed, 1);
  assert.equal(r.sent, 0);
  assert.equal(stub.calls.length, 0);
  // Config arrives later the same day => the digest still goes out.
  await settings.mergeCredentials({ resendApiKey: "re_test", resendFrom: "crm@test.dev" });
  const r2 = await notifications.runDueDigests();
  assert.equal(r2.sent, 1, "the unconfigured early-return must not burn the daily claim");
});
