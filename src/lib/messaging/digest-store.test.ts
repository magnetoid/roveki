import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch, type FetchStub } from "@/lib/test/fetch-stub";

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
  stub = installFetchStub([{ match: /api\.resend\.com\/emails/, reply: { json: { id: "email_1" } } }]);
  await settings.mergeCredentials({ resendApiKey: "re_test", resendFrom: "crm@test.dev" });
  const mk = (n: string) => ({
    email: `${n}@test.dev`, emailNormalized: `${n}@test.dev`, name: n, role: "sales", passwordHash: "x",
  });
  const [tasker, reorderOnly] = await db.insert(schema.users).values([mk("tasker"), mk("reorderonly")]).returning({ id: schema.users.id });
  await db.insert(schema.tasks).values({
    customerKey: "late@x.com", title: "Call the clinic", status: "open", assignedUserId: tasker.id,
    dueAt: new Date(Date.now() - 86_400_000), createdBy: tasker.id,
  });
  await db.insert(schema.customerMetrics).values([
    { customerKey: "late@x.com", source: "woo", reorderStatus: "overdue" },
    { customerKey: "late2@x.com", source: "woo", reorderStatus: "overdue" },
  ]);
  await db.insert(schema.customerOwnership).values([
    { customerKey: "late@x.com", assignedUserId: tasker.id },
    { customerKey: "late2@x.com", assignedUserId: reorderOnly.id },
  ]);
});

test("with the store off, the digest carries no reorder count", async () => {
  const on = await notifications.buildDigests();
  assert.equal(on.length, 2, "store on: the task owner and the reorder-only owner both get one");

  await settings.setPluginEnabled("store", false);
  const off = await notifications.buildDigests();
  assert.equal(off.length, 1, "no reorder-only owner");
  assert.equal(off[0].dueReorder, 0);

  const r = await notifications.runDueDigests();
  assert.equal(r.sent, 1);
  const html = stub.calls
    .filter((c) => /resend\.com\/emails/.test(c.url))
    .map((c) => String((c.body as { html?: string }).html ?? ""))
    .join("\n");
  assert.ok(html.length > 0);
  assert.doesNotMatch(html, /reorder/i);
});
