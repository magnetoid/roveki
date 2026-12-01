import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/** Dynamic newsletters plugin settings: the shop link pattern and the
 * categories best-sellers may fill empty slots from. */

let s: typeof import("@/lib/settings");

before(async () => {
  await installTestDb();
  s = await import("@/lib/settings");
});

beforeEach(async () => {
  await resetTestDb();
  // resetTestDb can't reach the settings module's 60s in-process cache; an
  // empty merge is a no-op write whose only effect is clearing it.
  await s.mergeCredentials({});
});

after(teardownTestDb);

test("defaults are empty", async () => {
  assert.deepEqual(await s.getDynamicNewsletterSettings(), { shopLinkPattern: "", fillCategoryIds: [] });
});

test("round-trips and sanitises category ids", async () => {
  await s.saveDynamicNewsletterSettings({
    shopLinkPattern: " https://shop.example.com/products/{handle} ",
    fillCategoryIds: [3, 3, -1, 2.5, 7] as number[],
  });
  assert.deepEqual(await s.getDynamicNewsletterSettings(), {
    shopLinkPattern: "https://shop.example.com/products/{handle}",
    fillCategoryIds: [3, 7],
  });
});

test("empty pattern clears it, and a patch leaves other fields alone", async () => {
  await s.saveDynamicNewsletterSettings({ shopLinkPattern: "https://a.example/{handle}", fillCategoryIds: [4] });
  await s.saveDynamicNewsletterSettings({ shopLinkPattern: "" });
  assert.deepEqual(await s.getDynamicNewsletterSettings(), { shopLinkPattern: "", fillCategoryIds: [4] });
});
