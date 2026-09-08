// → src/lib/gtasks/sync.resilience.test.ts (audit E1/E2/E3/E6, v0.5.118)
import { test, before, beforeEach, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch, type FetchStub } from "@/lib/test/fetch-stub";

/**
 * RESILIENCE of the Google Tasks two-way sync (audit E1/E2/E3/E6), against a
 * stubbed Tasks API:
 *  - E1: one poison insert no longer aborts the whole run — later tasks still
 *    push, PULL still runs, and the error is recorded;
 *  - E2: a crash between the remote insert and the id-save (left as a
 *    `pending:` marker) is reconciled by ADOPTING the orphaned Google task —
 *    no duplicate insert;
 *  - E3: a failed delete keeps the googleTaskId mapping (only a confirmed or
 *    404/410 "already gone" delete clears it) so cancelled tasks can't resurrect;
 *  - E6: a failed patch holds the push watermark back and records the error
 *    instead of being silently swallowed while the watermark advances.
 */

let sync: typeof import("./sync");
let crypto: typeof import("@/lib/crypto");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let userId: number;
let stub: FetchStub | null = null;

const GTASKS_SCOPE = "https://www.googleapis.com/auth/tasks";

async function seedAccount(over: Partial<typeof schema.googleCalendarAccounts.$inferInsert> = {}) {
  await db.insert(schema.googleCalendarAccounts).values({
    userId,
    refreshTokenEnc: crypto.encryptSecret("refresh"),
    accessTokenEnc: crypto.encryptSecret("live-token"),
    accessTokenExpiresAt: new Date(Date.now() + 3_600_000), // valid → no OAuth call
    scopes: GTASKS_SCOPE,
    tasksSync: true,
    taskListId: "L1",
    tasksSyncedAt: new Date("2026-07-01T00:00:00Z"),
    ...over,
  });
}

async function seedTask(t: Partial<typeof schema.tasks.$inferInsert> & { title: string }) {
  const [row] = await db
    .insert(schema.tasks)
    .values({ type: "follow_up", status: "open", assignedUserId: userId, createdBy: userId, ...t })
    .returning({ id: schema.tasks.id });
  return row.id;
}

const LISTS = { match: /\/users\/@me\/lists/, reply: { json: { items: [{ id: "L1", title: "Derma CRM" }] } } };
const account = async () =>
  (await db.select().from(schema.googleCalendarAccounts))[0];

before(async () => {
  process.env.AUTH_SECRET = "test-secret-for-gtasks";
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  crypto = await import("@/lib/crypto");
  sync = await import("./sync");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  const [u] = await db
    .insert(schema.users)
    .values({ email: "g@staff.dev", emailNormalized: "g@staff.dev", name: "G", role: "sales", passwordHash: "x" })
    .returning({ id: schema.users.id });
  userId = u.id;
});
afterEach(() => {
  if (stub) restoreFetch();
  stub = null;
});

test("E1: a poison insert records an error but the run continues — later tasks still push", async () => {
  await seedAccount();
  await seedTask({ title: "Poison" });
  await seedTask({ title: "Healthy" });
  stub = installFetchStub([
    LISTS,
    { match: /\/lists\/L1\/tasks\?/, reply: { json: { items: [] } } },
  ]);
  // Insert: reject "Poison", accept everything else.
  stub.routes.unshift({
    match: /\/lists\/L1\/tasks$/,
    reply: { status: 400, json: { error: "bad" } },
  });
  // The stub matches in order; we need per-body branching — emulate by letting
  // the first POST fail and then re-routing successes. Simplest deterministic
  // route: fail exactly the first POST (tasks are pushed in insert order).
  let firstPost = true;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "POST" && /\/lists\/L1\/tasks$/.test(url)) {
      if (firstPost) {
        firstPost = false;
        return new Response(JSON.stringify({ error: "bad" }), { status: 400 });
      }
      return new Response(JSON.stringify({ id: "g-new" }), { status: 200 });
    }
    return origFetch(input as never, init);
  }) as typeof fetch;

  const res = await sync.syncUserTasks(userId);
  assert.equal(res.pushed, 1, "the healthy task still pushed after the poison one failed");
  const rows = await db.select().from(schema.tasks);
  const healthy = rows.find((r) => r.title === "Healthy");
  const poison = rows.find((r) => r.title === "Poison");
  assert.equal(healthy?.googleTaskId, "g-new");
  assert.match(poison?.googleTaskId ?? "", /^pending:/, "failed insert leaves its reconcile marker");
  const acc = await account();
  assert.ok(acc.tasksSyncError, "first push error recorded");
  assert.equal(
    acc.tasksSyncedAt?.toISOString(),
    "2026-07-01T00:00:00.000Z",
    "push watermark held back on a failed run",
  );
});

test("E2: a pending marker adopts the orphaned Google task instead of inserting a duplicate", async () => {
  await seedAccount();
  const due = new Date("2026-08-01T00:00:00Z");
  const id = await seedTask({ title: "Call Bob", dueAt: due });
  // Simulate the crash aftermath: marker persisted, Google task created but unmapped.
  const { eq } = await import("drizzle-orm");
  await db.update(schema.tasks).set({ googleTaskId: `pending:${id}` }).where(eq(schema.tasks.id, id));
  stub = installFetchStub([
    LISTS,
    {
      match: /\/lists\/L1\/tasks\?/,
      reply: { json: { items: [{ id: "g-orphan", title: "Call Bob", due: "2026-08-01T00:00:00.000Z", status: "needsAction" }] } },
    },
  ]);

  const res = await sync.syncUserTasks(userId);
  const [row] = await db.select().from(schema.tasks);
  assert.equal(row.googleTaskId, "g-orphan", "orphan adopted by fingerprint");
  assert.equal(res.pulled, 0, "the orphan was NOT re-imported as a new CRM task");
  assert.ok(!stub.calls.some((c) => c.method === "POST" && /\/lists\/L1\/tasks$/.test(c.url)), "no duplicate insert");
  assert.equal((await account()).tasksSyncError, null);
});

test("E3: a failed delete keeps the mapping; a 404 'already gone' clears it", async () => {
  await seedAccount();
  const keepId = await seedTask({ title: "KeepMapped", status: "cancelled", googleTaskId: "g-keep" });
  const goneId = await seedTask({ title: "AlreadyGone", status: "cancelled", googleTaskId: "g-gone" });
  void keepId;
  void goneId;
  stub = installFetchStub([
    LISTS,
    { match: /\/lists\/L1\/tasks\?/, reply: { json: { items: [] } } },
    { match: /\/lists\/L1\/tasks\/g-keep/, reply: { status: 500, json: { error: "boom" } } },
    { match: /\/lists\/L1\/tasks\/g-gone/, reply: { status: 404, json: { error: "gone" } } },
  ]);

  await sync.syncUserTasks(userId);
  const rows = await db.select().from(schema.tasks);
  assert.equal(rows.find((r) => r.title === "KeepMapped")?.googleTaskId, "g-keep", "failed delete keeps the mapping");
  assert.equal(rows.find((r) => r.title === "AlreadyGone")?.googleTaskId, null, "already-gone delete clears it");
  assert.ok((await account()).tasksSyncError, "the failed delete is recorded");
});

test("#4: a CRM completion pushed to Google is NOT reverted by the same run's stale PULL", async () => {
  await seedAccount();
  // Completed in the CRM after the last sync → due to push. Google's snapshot
  // (fetched up front) still shows needsAction because the push hasn't happened yet.
  await seedTask({
    title: "Finish report",
    status: "completed",
    googleTaskId: "g1",
    completedAt: new Date("2026-07-02T09:00:00Z"),
    updatedAt: new Date("2026-07-02T09:00:00Z"),
  });
  stub = installFetchStub([
    LISTS,
    { match: /\/lists\/L1\/tasks\?/, reply: { json: { items: [{ id: "g1", title: "Finish report", status: "needsAction" }] } } },
    { match: /\/lists\/L1\/tasks\/g1/, reply: { json: { id: "g1" } } }, // patch succeeds
  ]);

  await sync.syncUserTasks(userId);

  const [row] = await db.select().from(schema.tasks);
  assert.equal(row.status, "completed", "the pushed completion is preserved, not oscillated back to open");
  assert.ok(row.completedAt, "completedAt kept");
  assert.ok(
    stub.calls.some((c) => c.method === "PATCH" && /\/lists\/L1\/tasks\/g1/.test(c.url)),
    "the completion was pushed to Google",
  );
});

test("#18: two same-fingerprint orphans are both adopted — no duplicate insert", async () => {
  await seedAccount();
  const due = new Date("2026-08-01T00:00:00Z");
  const { eq, inArray } = await import("drizzle-orm");
  const id1 = await seedTask({ title: "Call back", dueAt: due });
  const id2 = await seedTask({ title: "Call back", dueAt: due });
  // Both crashed after creating their Google task — two pending markers, two
  // orphans that share the SAME fingerprint (title + due).
  await db.update(schema.tasks).set({ googleTaskId: `pending:${id1}` }).where(eq(schema.tasks.id, id1));
  await db.update(schema.tasks).set({ googleTaskId: `pending:${id2}` }).where(eq(schema.tasks.id, id2));
  stub = installFetchStub([
    LISTS,
    {
      match: /\/lists\/L1\/tasks\?/,
      reply: {
        json: {
          items: [
            { id: "g-a", title: "Call back", due: "2026-08-01T00:00:00.000Z", status: "needsAction" },
            { id: "g-b", title: "Call back", due: "2026-08-01T00:00:00.000Z", status: "needsAction" },
          ],
        },
      },
    },
  ]);

  const res = await sync.syncUserTasks(userId);

  assert.ok(
    !stub.calls.some((c) => c.method === "POST" && /\/lists\/L1\/tasks$/.test(c.url)),
    "neither pending task inserted a duplicate Google task",
  );
  const rows = await db.select().from(schema.tasks).where(inArray(schema.tasks.id, [id1, id2]));
  const linked = rows.map((r) => r.googleTaskId).sort();
  assert.deepEqual(linked, ["g-a", "g-b"], "both orphans adopted, one each");
  assert.equal(res.pulled, 0, "no orphan re-imported as a new task");
});

test("E6: a failed patch records the error and holds the watermark back", async () => {
  await seedAccount();
  await seedTask({ title: "Edited", googleTaskId: "g-edit", updatedAt: new Date("2026-07-02T00:00:00Z") });
  stub = installFetchStub([
    LISTS,
    { match: /\/lists\/L1\/tasks\?/, reply: { json: { items: [{ id: "g-edit", title: "Edited", status: "needsAction" }] } } },
    { match: /\/lists\/L1\/tasks\/g-edit/, reply: { status: 500, json: { error: "boom" } } },
  ]);

  await sync.syncUserTasks(userId);
  const acc = await account();
  assert.ok(acc.tasksSyncError, "patch failure recorded, not swallowed");
  assert.equal(
    acc.tasksSyncedAt?.toISOString(),
    "2026-07-01T00:00:00.000Z",
    "watermark held back so the edit retries next run",
  );
});
