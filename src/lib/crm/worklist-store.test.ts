import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

let worklist: typeof import("@/lib/crm/worklist");
let settings: typeof import("@/lib/settings");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  settings = await import("@/lib/settings");
  worklist = await import("@/lib/crm/worklist");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  // The settings read is cached in-process; an empty merge clears it.
  await settings.mergeCredentials({});
  await db.insert(schema.customerMetrics).values({
    customerKey: "late@x.com", source: "woo", aov: "250", reorderStatus: "overdue",
  });
});

test("with the store off, My Day has no reorder queue", async () => {
  const on = await worklist.getWorklist(1, true);
  assert.ok(on.rows.some((r) => r.key === "reorder:queue"), "store on keeps the reorder queue");
  assert.equal(on.counts.reorders, 1);

  await settings.setPluginEnabled("store", false);
  const off = await worklist.getWorklist(1, true);
  assert.ok(!off.rows.some((r) => r.key === "reorder:queue"));
  assert.equal(off.counts.reorders, 0);
  assert.equal(off.reorderPence, 0);
});

test("with the store off, replies and tasks carry no store value", async () => {
  // A recognised sender (basket 250) and two tasks on that customer: one the
  // reconciler scored (money at risk 80), one it did not (falls back to the basket).
  await db.insert(schema.messages).values({
    customerKey: "late@x.com", channel: "email", direction: "in", body: "Hello",
  });
  await db.insert(schema.tasks).values([
    { title: "Scored", customerKey: "late@x.com", assignedUserId: 1, createdBy: 1, score: "80" },
    { title: "Unscored", customerKey: "late@x.com", assignedUserId: 1, createdBy: 1 },
  ]);
  const value = (w: Awaited<ReturnType<typeof worklist.getWorklist>>, pick: (r: (typeof w.rows)[number]) => boolean) =>
    w.rows.find(pick)?.valuePence;

  const on = await worklist.getWorklist(1, true);
  assert.equal(value(on, (r) => r.kind === "reply"), 25000, "store on: the reply is worth the sender's basket");
  assert.equal(value(on, (r) => r.title === "Scored"), 8000, "store on: a scored task is worth its money at risk");
  assert.equal(value(on, (r) => r.title === "Unscored"), 25000, "store on: an unscored task falls back to the basket");

  await settings.setPluginEnabled("store", false);
  const off = await worklist.getWorklist(1, true);
  assert.equal(value(off, (r) => r.kind === "reply"), null, "store off: no basket on the reply");
  assert.equal(value(off, (r) => r.title === "Scored"), null, "store off: no money at risk on the task");
  assert.equal(value(off, (r) => r.title === "Unscored"), null, "store off: no basket on the task");
});
