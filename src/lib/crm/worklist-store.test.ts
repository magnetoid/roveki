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
