import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Settling a CRM draft against the store order it became.
 *
 * The loop used to stop at "order created": a draft sat at 'sent' forever, so a
 * payment landing on Friday was noticed on Monday, and a store-cancelled order
 * killed the pay-link with nobody told. The transition itself is what triggers
 * the notification, so these tests are really about making sure it happens
 * exactly once and never fights anything else.
 */
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let drafts: typeof import("./order-drafts");

async function seedDraft(id: number, status: string, wooOrderId: number | null) {
  await pg.query(
    `INSERT INTO order_drafts (id, status, woo_order_id, created_by, owner_id, currency)
     VALUES ($1, $2, $3, 1, 7, 'GBP')`,
    [id, status, wooOrderId],
  );
}

before(async () => {
  ({ pg } = await installTestDb());
  drafts = await import("./order-drafts");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
});

test("a paid store order settles the draft, once", async () => {
  await seedDraft(1, "sent", 500);

  const first = await drafts.reconcileDraftOrder(500, "completed");
  assert.ok(first, "the transition is reported");
  assert.equal(first.to, "paid");
  assert.equal(first.ownerId, 7, "the draft's owner is who hears about it");

  // A duplicate push (or the sync's catch-up pass running alongside) must not
  // announce the same payment twice — the UPDATE ... WHERE status='sent' is what
  // makes that true, with no separate "notified" flag to keep in step.
  const second = await drafts.reconcileDraftOrder(500, "completed");
  assert.equal(second, null, "second call reports nothing to announce");
});

test("a cancelled store order settles the draft as cancelled", async () => {
  await seedDraft(2, "sent", 501);
  const r = await drafts.reconcileDraftOrder(501, "cancelled");
  assert.equal(r?.to, "cancelled", "the rep needs to know the pay-link is dead");
});

test("an order still awaiting payment changes nothing", async () => {
  await seedDraft(3, "sent", 502);
  assert.equal(await drafts.reconcileDraftOrder(502, "pending"), null);
  assert.equal(await drafts.reconcileDraftOrder(502, "on-hold"), null);
  const { rows } = await pg.query<{ status: string }>(`SELECT status FROM order_drafts WHERE id = 3`);
  assert.equal(rows[0].status, "sent", "still waiting, so still 'sent'");
});

test("never touches a draft that is mid-send", async () => {
  // 'sending' is the create-order claim. Moving it would break the idempotency
  // that stops a retry creating a second real order.
  await seedDraft(4, "sending", 503);
  assert.equal(await drafts.reconcileDraftOrder(503, "completed"), null);
  const { rows } = await pg.query<{ status: string }>(`SELECT status FROM order_drafts WHERE id = 4`);
  assert.equal(rows[0].status, "sending");
});

test("never overrides a status a human set", async () => {
  // Someone marking a draft cancelled by hand has made a decision; a late store
  // push must not quietly undo it.
  await seedDraft(5, "cancelled", 504);
  assert.equal(await drafts.reconcileDraftOrder(504, "completed"), null);
  const { rows } = await pg.query<{ status: string }>(`SELECT status FROM order_drafts WHERE id = 5`);
  assert.equal(rows[0].status, "cancelled");
});

test("the batch pass settles drafts whose push was missed", async () => {
  // The plugin pushes fire-and-forget, so a dropped one would strand a paid
  // order's draft indefinitely. This is the net under that.
  await seedDraft(6, "sent", 505);
  await seedDraft(7, "sent", 506);
  await pg.query(
    `INSERT INTO woo_orders (id, status, date_created, total) VALUES (505,'completed','2026-07-30T10:00:00Z',100),
                                                                    (506,'pending','2026-07-30T10:00:00Z',50)`,
  );
  const settled = await drafts.reconcileSentDrafts();
  assert.equal(settled.length, 1, "only the one the store says is paid");
  assert.equal(settled[0].draftId, 6);
});

test("wc- prefixed statuses are understood", async () => {
  await seedDraft(8, "sent", 507);
  assert.equal((await drafts.reconcileDraftOrder(507, "wc-processing"))?.to, "paid");
});

/**
 * Deep sweep 2026-08-01: the "your customer paid £X" notification quoted the
 * CRM's own ESTIMATE of the total, not what the store charged.
 *
 * getDraftView().total is Σ qty × unitAmount + shipping, seeded from
 * woo_products.price — no VAT, no coupon, no delivery tax. The modules around it
 * say as much: create-order.ts ("the store is the pricing authority"),
 * price-order.ts ("the CRM can only estimate a total … wrong in both
 * directions"), and the editor labels the same figure "Estimated total" on
 * screen. Announcing it as a past-tense fact about someone's money dropped every
 * one of those hedges — and the draft page beside it showed the real number, so
 * the two disagreed by construction.
 */
async function seedStoreOrder(id: number, total: string, currency = "GBP") {
  await pg.query(
    `INSERT INTO woo_orders (id, email_normalized, status, date_created, total, total_tax, currency)
     VALUES ($1, 'buyer@x.com', 'completed', now(), $2, 0, $3)`,
    [id, total, currency],
  );
}

test("the paid total comes from the STORE, not the CRM's estimate", async () => {
  await seedDraft(2, "sent", 600);
  // The draft has no line items, so the CRM estimate is 0 — the store's figure
  // is the only correct one, and a £0 "they paid" notification is the exact
  // failure this guards.
  await seedStoreOrder(600, "1105.20", "EUR");

  const r = await drafts.reconcileDraftOrder(600, "completed");
  assert.ok(r);
  assert.equal(r.total, 1105.2, "what the customer was actually charged");
  assert.equal(r.totalIsAuthoritative, true);
  assert.equal(r.currency, "EUR", "and the store's currency with it");
});

test("no store row yet → the estimate is used, but flagged as not authoritative", async () => {
  await seedDraft(3, "sent", 700); // deliberately no woo_orders row

  const r = await drafts.reconcileDraftOrder(700, "completed");
  assert.ok(r, "the draft still settles — a missing mirror row must not strand it");
  assert.equal(r.totalIsAuthoritative, false, "so the caller drops the figure from the message");
  assert.equal(r.currency, "GBP", "falls back to the draft's own currency");
});
