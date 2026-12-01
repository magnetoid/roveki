import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

let service: typeof import("./service");
let settings: typeof import("@/lib/settings");
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];

before(async () => {
  ({ pg } = await installTestDb());
  settings = await import("@/lib/settings");
  service = await import("./service");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  // The settings read is cached in-process; an empty merge clears it.
  await settings.mergeCredentials({});
});

const templateCount = async () => {
  const { rows } = await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM segments WHERE kind = 'template'`);
  return rows[0].n;
};

test("with the store off, no store segment templates are installed", async () => {
  await pg.query(`INSERT INTO product_replenishment (product_id, name, buyers_count) VALUES (7, 'Widget', 3)`);

  await service.installTemplates(5);
  assert.ok((await templateCount()) > 0, "store on installs the templates as today");

  await pg.query(`DELETE FROM segments WHERE kind = 'template'`);
  await settings.setPluginEnabled("store", false);
  try {
    const res = await service.installTemplates(5);
    assert.equal(res.installed, 0);
    assert.equal(await templateCount(), 0);
  } finally {
    await settings.setPluginEnabled("store", true);
  }
});

test("switching the store off leaves templates that are already installed", async () => {
  await service.installTemplates(0);
  const before = await templateCount();
  await settings.setPluginEnabled("store", false);
  try {
    await service.installTemplates(5);
    assert.equal(await templateCount(), before);
  } finally {
    await settings.setPluginEnabled("store", true);
  }
});
