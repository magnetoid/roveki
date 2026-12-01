import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Dynamic newsletters on the campaign: the picks are saved with the draft,
 * survive a duplicate, and each recipient's body gets their own books with no
 * token left behind.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let store: typeof import("@/lib/campaigns/store");
let engine: typeof import("@/lib/campaigns/engine");
let books: typeof import("@/lib/dynamic-newsletters/context");
let settings: typeof import("@/lib/settings");
let userId: number;

before(async () => {
  const t = await installTestDb();
  pg = t.pg;
  db = t.db as never;
  schema = await import("@/db/schema");
  settings = await import("@/lib/settings");
  store = await import("@/lib/campaigns/store");
  engine = await import("@/lib/campaigns/engine");
  books = await import("@/lib/dynamic-newsletters/context");
});

beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({});
  await settings.setPluginEnabled("dynamic-newsletters", true);
  const [u] = await db
    .insert(schema.users)
    .values({ email: "m@test.dev", emailNormalized: "m@test.dev", name: "M", role: "admin", passwordHash: "x" })
    .returning({ id: schema.users.id });
  userId = u.id;
  await pg.query(
    `INSERT INTO woo_products (id, name, status, price, raw) VALUES
     (4, 'Book D', 'published', 10, '{}'::jsonb),
     (5, 'Book E', 'published', 10, '{}'::jsonb)`,
  );
  await pg.query(
    `INSERT INTO woo_orders (id, status, email, email_normalized, date_created, raw)
     VALUES (1, 'completed', 'r@x.com', 'r@x.com', now(), '{}'::jsonb)`,
  );
  await pg.query(`INSERT INTO woo_order_items (id, order_id, product_id, name, quantity) VALUES (101, 1, 4, 'Book D', 1)`);
});

after(teardownTestDb);

test("updateDraft sanitises and saves the picks; null clears them", async () => {
  const id = await store.createCampaign({ name: "N", channel: "email", segmentId: null, body: "" }, userId);
  await store.updateDraft(id, { bookPicks: { productIds: [4, 4, 5], showPrices: false } });
  assert.deepEqual((await store.getCampaign(id))!.bookPicks, { productIds: [4, 5], showPrices: false });
  await store.updateDraft(id, { bookPicks: null });
  assert.equal((await store.getCampaign(id))!.bookPicks, null);
});

test("duplicating keeps the picks", async () => {
  const id = await store.createCampaign(
    { name: "N", channel: "email", segmentId: null, body: "<p>{book_1_name}</p>" },
    userId,
  );
  await store.updateDraft(id, { bookPicks: { productIds: [4], showPrices: true } });
  const copy = await store.duplicateCampaign(id, userId, {});
  assert.deepEqual((await store.getCampaign((copy as { id: number }).id))!.bookPicks, {
    productIds: [4],
    showPrices: true,
  });
});

test("each recipient's body gets their own books, and no token is left", async () => {
  const id = await store.createCampaign(
    { name: "N", channel: "email", segmentId: null, subject: "S", body: "<p>{book_1_name}|{book_2_name}|{book_3_name}</p>" },
    userId,
  );
  await store.updateDraft(id, { bookPicks: { productIds: [4, 5], showPrices: true } });
  const c = (await store.getCampaign(id))!;
  const render = books.createBookRenderer(c);
  const mine = await engine.renderCampaignContent(c, "r@x.com", null, render);
  const other = await engine.renderCampaignContent(c, "new@x.com", null, render);
  assert.ok(mine.body.startsWith("<p>Book E|"), mine.body);
  assert.ok(other.body.startsWith("<p>Book D|Book E|"), other.body);
  assert.ok(!/\{book_/.test(mine.body));
});
