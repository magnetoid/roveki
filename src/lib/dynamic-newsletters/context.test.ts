import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Each reader's books, from the real mirror tables: what counts as owned
 * (product, variant SKU, title — including imported lines with no product
 * link, other formats of the same title, and merged-away emails), which
 * statuses don't count, best-seller ranking and fill categories, and the
 * plugin's graceful-off.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let ctxs: typeof import("./context");
let own: typeof import("./ownership");
let settings: typeof import("@/lib/settings");

const R = "r@x.com";

type Line = { productId: number | null; name: string | null; sku: string | null };

/** One order with its lines, dated now. */
async function order(id: number, email: string, status: string, items: Line[], raw: unknown = {}) {
  await pg.query(
    `INSERT INTO woo_orders (id, status, email, email_normalized, date_created, raw)
     VALUES ($1, $2, $3, $3, now(), $4::jsonb)`,
    [id, status, email, JSON.stringify(raw)],
  );
  let n = 0;
  for (const it of items) {
    n++;
    await pg.query(
      `INSERT INTO woo_order_items (id, order_id, product_id, name, sku, quantity) VALUES ($1, $2, $3, $4, $5, 1)`,
      [id * 100 + n, id, it.productId, it.name, it.sku],
    );
  }
}

before(async () => {
  ({ pg } = await installTestDb());
  settings = await import("@/lib/settings");
  ctxs = await import("./context");
  own = await import("./ownership");
});

beforeEach(async () => {
  await resetTestDb();
  // resetTestDb can't reach the settings module's 60s in-process cache; an
  // empty merge is a no-op write whose only effect is clearing it.
  await settings.mergeCredentials({});
  await settings.setPluginEnabled("dynamic-newsletters", true);
  await pg.query(
    `INSERT INTO woo_products (id, name, status, price, raw) VALUES
     (1, 'Hitler''s War (Hardback)', 'published', 20, '{}'::jsonb),
     (2, 'Hitler''s War - Paperback', 'published', 10, '{}'::jsonb),
     (3, 'Book C', 'published', 10, '{}'::jsonb),
     (4, 'Book D', 'published', 10, '{"variants":[{"sku":"BK-D-PB"}]}'::jsonb),
     (5, 'Book E', 'published', 10, '{}'::jsonb),
     (6, 'Draft Book', 'draft', 10, '{}'::jsonb),
     (7, 'Gift card', 'published', 25, '{}'::jsonb)`,
  );
  await pg.query(`INSERT INTO woo_categories (id, name) VALUES (10, 'Books'), (99, 'Gifts')`);
  await pg.query(
    `INSERT INTO woo_product_categories (product_id, category_id) VALUES
     (1, 10), (2, 10), (3, 10), (4, 10), (5, 10), (6, 10), (7, 99)`,
  );
});

after(teardownTestDb);

test("an imported, unlinked order line counts as owned (by title)", async () => {
  await order(1, R, "pending", [{ productId: null, name: "Book C", sku: null }]);
  const ctx = await ctxs.loadBookContext({ productIds: [3, 4, 5], showPrices: true });
  const { slots } = await ctxs.bookSlotsFor(ctx, R);
  assert.deepEqual(
    slots.slice(0, 2).map((s) => s.book.id),
    [4, 5],
  );
  assert.ok(!slots.some((s) => s.book.id === 3 && s.reason === "pick"));
});

test("buying the hardback makes the separate paperback owned", async () => {
  await order(1, R, "completed", [{ productId: 1, name: "Hitler's War (Hardback)", sku: null }]);
  const { slots, skippedPicks } = await ctxs.bookSlotsFor(
    await ctxs.loadBookContext({ productIds: [2, 4], showPrices: true }),
    R,
  );
  assert.equal(slots[0].book.id, 4);
  assert.deepEqual(
    skippedPicks.map((b) => b.id),
    [2],
  );
});

test("an unlinked line matches by variant SKU", async () => {
  await order(1, R, "on-hold", [{ productId: null, name: "Something else", sku: "bk-d-pb" }]);
  const { slots } = await ctxs.bookSlotsFor(await ctxs.loadBookContext({ productIds: [4, 5], showPrices: true }), R);
  assert.equal(slots[0].book.id, 5);
});

test("Medusa product_title in the order raw counts", async () => {
  await order(1, R, "completed", [{ productId: null, name: "Variant 1", sku: null }], {
    items: [{ product_title: "Book E" }],
  });
  const { slots } = await ctxs.bookSlotsFor(await ctxs.loadBookContext({ productIds: [5, 4], showPrices: true }), R);
  assert.equal(slots[0].book.id, 4);
});

test("cancelled, failed and refunded orders don't count", async () => {
  await order(1, R, "cancelled", [{ productId: 3, name: "Book C", sku: null }]);
  await order(2, R, "refunded", [{ productId: 3, name: "Book C", sku: null }]);
  await order(3, R, "failed", [{ productId: 3, name: "Book C", sku: null }]);
  const { slots } = await ctxs.bookSlotsFor(await ctxs.loadBookContext({ productIds: [3], showPrices: true }), R);
  assert.deepEqual([slots[0].book.id, slots[0].reason], [3, "pick"]);
});

test("orders under a merged-away email count for the surviving key", async () => {
  await pg.query(`INSERT INTO customer_aliases (old_key, new_key) VALUES ('old@x.com', $1)`, [R]);
  await order(1, "old@x.com", "completed", [{ productId: 3, name: "Book C", sku: null }]);
  const { slots } = await ctxs.bookSlotsFor(await ctxs.loadBookContext({ productIds: [3, 4], showPrices: true }), R);
  assert.equal(slots[0].book.id, 4);
  assert.equal(await own.resolveCustomerKey(" OLD@x.com "), R);
});

test("a pick that is no longer published is skipped", async () => {
  const ctx = await ctxs.loadBookContext({ productIds: [6, 4], showPrices: true });
  assert.deepEqual(
    ctx.picks.map((b) => b.id),
    [4],
  );
});

test("best-sellers rank by recent buyers and respect fill categories", async () => {
  for (let i = 0; i < 3; i++) await order(10 + i, `b${i}@x.com`, "completed", [{ productId: 7, name: "Gift card", sku: null }]);
  await order(20, "c@x.com", "completed", [{ productId: 5, name: "Book E", sku: null }]);
  assert.equal((await ctxs.loadBookContext(null)).bestSellers[0].id, 7);
  await settings.saveDynamicNewsletterSettings({ fillCategoryIds: [10] });
  const ctx = await ctxs.loadBookContext(null);
  assert.equal(ctx.bestSellers[0].id, 5);
  assert.ok(!ctx.bestSellers.some((b) => b.id === 7));
});

test("with the plugin off every reader gets the first picks", async () => {
  await settings.setPluginEnabled("dynamic-newsletters", false);
  await order(1, R, "completed", [{ productId: 3, name: "Book C", sku: null }]);
  const { slots } = await ctxs.bookSlotsFor(await ctxs.loadBookContext({ productIds: [3, 4], showPrices: true }), R);
  assert.deepEqual([slots[0].book.id, slots[0].reason], [3, "pick"]);
});

test("the renderer returns nothing for a body without book tokens, and fills from best-sellers without picks", async () => {
  assert.deepEqual(await ctxs.createBookRenderer({ body: "<p>{first_name}</p>", bookPicks: null })(R), {});
  const v = await ctxs.createBookRenderer({ body: "<p>{book_1_name}</p>", bookPicks: null })(R);
  assert.notEqual(v.book_1_name, "");
});

test("checkReader resolves the typed email and explains the picks", async () => {
  await order(1, R, "completed", [{ productId: 3, name: "Book C", sku: null }]);
  const r = await ctxs.checkReader(" R@X.com ", [3, 4]);
  assert.equal(r.hasOrders, true);
  assert.deepEqual([r.books[0].id, r.books[0].reason], [4, "pick"]);
  assert.deepEqual(
    r.skipped.map((b) => b.id),
    [3],
  );
  const stranger = await ctxs.checkReader("nobody@x.com", [3, 4]);
  assert.equal(stranger.hasOrders, false);
  assert.equal(stranger.books[0].id, 3);
});

test("a context load that fails is retried for the next reader, not cached for the batch", async () => {
  const render = ctxs.createBookRenderer({ body: "<p>{book_1_name}</p>", bookPicks: { productIds: [3], showPrices: true } });
  // A real database error on the first reader's load: the catalogue table is briefly missing.
  await pg.query(`ALTER TABLE woo_products RENAME TO woo_products_gone`);
  try {
    await assert.rejects(render(R));
  } finally {
    await pg.query(`ALTER TABLE woo_products_gone RENAME TO woo_products`);
  }
  assert.equal((await render(R)).book_1_name, "Book C");
});

test("a pick without a cover is sent with the stand-in cover from the app's public URL", async () => {
  const saved = process.env.APP_URL;
  process.env.APP_URL = "https://crm.example.com/";
  try {
    const v = await ctxs.createBookRenderer({
      body: `<img src="{book_1_image}">`,
      bookPicks: { productIds: [3], showPrices: true },
    })(R);
    assert.equal(v.book_1_image, "https://crm.example.com/email/no-cover.png");
  } finally {
    if (saved === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = saved;
  }
});
