import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/** Product search behind the designer's commerce blocks: published only,
 * name/SKU match, image/permalink extracted from the raw Woo JSON. */
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let lib: typeof import("./products");

before(async () => {
  ({ pg } = await installTestDb());
  lib = await import("./products");
});

beforeEach(async () => {
  await resetTestDb();
  await pg.query(
    `INSERT INTO woo_products (id, name, sku, status, price, regular_price, total_sales, raw) VALUES
     (1, 'Prodermis Serum', 'PS-30', 'publish', 24.5, 30, 120,
      '{"permalink":"https://shop.example/p/serum","images":[{"src":"https://shop.example/i/serum.jpg"}]}'::jsonb),
     (2, 'Renewal Cream',  'RC-50', 'publish', 40, NULL, 300, '{"images":[]}'::jsonb),
     (3, 'Old Draft Oil',  'OD-10', 'draft',   10, NULL, 999, '{}'::jsonb)`,
  );
});

after(teardownTestDb);

test("empty query returns top sellers, published only, best-selling first", async () => {
  const rows = await lib.searchCampaignProducts("");
  assert.deepEqual(
    rows.map((r) => r.id),
    [2, 1],
  );
});

test("matches by name and by SKU, case-insensitive", async () => {
  assert.equal((await lib.searchCampaignProducts("serum"))[0]?.id, 1);
  assert.equal((await lib.searchCampaignProducts("rc-50"))[0]?.id, 2);
  assert.equal((await lib.searchCampaignProducts("no-such")).length, 0);
});

test("extracts imageUrl and permalink from the raw Woo JSON (null when absent)", async () => {
  const [serum] = await lib.searchCampaignProducts("serum");
  assert.equal(serum.imageUrl, "https://shop.example/i/serum.jpg");
  assert.equal(serum.permalink, "https://shop.example/p/serum");
  const [cream] = await lib.searchCampaignProducts("cream");
  assert.equal(cream.imageUrl, null);
  assert.equal(cream.permalink, null);
});

test("draft products never surface", async () => {
  assert.equal((await lib.searchCampaignProducts("oil")).length, 0);
});
