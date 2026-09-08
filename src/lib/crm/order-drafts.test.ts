import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Order drafts (piece 2a) — CRM-side order/quote assembly. Round-trips through
 * PGlite: create → view (items + totals + customer name), update (item swap),
 * list, status transition, delete. Charter-safe: no store writes anywhere here.
 */

let lib: typeof import("./order-drafts");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  lib = await import("./order-drafts");
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("draftTotal: sums quantity × unit price, tolerates junk/nulls", () => {
  assert.equal(lib.draftTotal([{ quantity: 2, unitAmount: "10.5" }, { quantity: 3, unitAmount: 4 }]), 33);
  assert.equal(lib.draftTotal([{ quantity: 2, unitAmount: null }, { quantity: 1, unitAmount: "abc" }]), 0);
});

test("createDraft + getDraftView: round-trips items, total, and customer name", async () => {
  await db.insert(schema.customerContact).values({ customerKey: "buyer@x.com", name: "Buyer One" });
  const id = await lib.createDraft(
    {
      customerKey: "buyer@x.com",
      currency: "GBP",
      couponCode: "WELCOME10",
      customerNote: "leave at reception",
      items: [
        { productId: 501, name: "Serum", sku: "SER-1", quantity: 2, unitAmount: 25 },
        { productId: 502, name: "Cream", quantity: 1, unitAmount: "12.50" },
        { name: "  ", quantity: 1, unitAmount: 99 }, // blank line — dropped
      ],
    },
    7,
  );

  const v = await lib.getDraftView(id);
  assert.ok(v);
  assert.equal(v!.customerName, "Buyer One", "name joined from customer_contact");
  assert.equal(v!.couponCode, "WELCOME10");
  assert.equal(v!.createdBy, 7);
  assert.equal(v!.items.length, 2, "blank line dropped");
  assert.equal(v!.total, 62.5, "2×25 + 1×12.5");
  const serum = v!.items.find((i) => i.productId === 501)!;
  assert.equal(serum.lineTotal, 50);
});

test("updateDraft: swaps the whole item set and scalar fields", async () => {
  const id = await lib.createDraft({ items: [{ name: "Old", quantity: 1, unitAmount: 5 }] }, 1);
  await lib.updateDraft(id, { note: "internal", items: [{ productId: 9, name: "New", quantity: 3, unitAmount: 2 }] });
  const v = await lib.getDraftView(id);
  assert.equal(v!.note, "internal");
  assert.equal(v!.items.length, 1);
  assert.equal(v!.items[0].name, "New");
  assert.equal(v!.total, 6);
});

test("delivery: the quote total is goods + delivery, and half a line is never stored", async () => {
  // The total has to match what the customer will actually be asked to pay, or
  // the quote and the pay-link disagree.
  const id = await lib.createDraft(
    {
      shippingLabel: "Standard delivery",
      shippingAmount: 4.95,
      items: [{ productId: 1, name: "Serum", quantity: 2, unitAmount: 10 }],
    },
    1,
  );
  const v = await lib.getDraftView(id);
  assert.equal(v!.goodsTotal, 20);
  assert.equal(v!.total, 24.95, "goods + delivery");
  assert.equal(v!.shippingLabel, "Standard delivery");

  // An amount with no label is unexplainable on the customer's order; a label
  // with no amount promises a charge we can't put a number on. Neither is kept.
  const amountOnly = await lib.createDraft({ shippingAmount: 4.95, items: [{ name: "X", quantity: 1, unitAmount: 5 }] }, 1);
  const a = await lib.getDraftView(amountOnly);
  assert.equal(a!.shippingAmount, null);
  assert.equal(a!.total, 5, "no phantom delivery in the total");

  const labelOnly = await lib.createDraft({ shippingLabel: "Delivery", items: [{ name: "X", quantity: 1, unitAmount: 5 }] }, 1);
  assert.equal((await lib.getDraftView(labelOnly))!.shippingLabel, null);
});

test("delivery: repricing with an amount-only PATCH keeps the line", async () => {
  const id = await lib.createDraft(
    { shippingLabel: "Standard", shippingAmount: 4.95, items: [{ name: "X", quantity: 1, unitAmount: 10 }] },
    1,
  );
  // Naming only one half must resolve against what's stored, not delete the line.
  await lib.updateDraft(id, { shippingAmount: 6.5 });
  const v = await lib.getDraftView(id);
  assert.equal(v!.shippingLabel, "Standard", "label kept");
  assert.equal(Number(v!.shippingAmount), 6.5, "repriced");
  assert.equal(v!.total, 16.5);
});

test("delivery: clearing the label on a PATCH clears the amount with it", async () => {
  const id = await lib.createDraft(
    { shippingLabel: "Express", shippingAmount: 9.95, items: [{ name: "X", quantity: 1, unitAmount: 10 }] },
    1,
  );
  // The operator removes delivery from the quote. If the amount survived, the
  // customer would still be charged it with nothing on the order explaining why.
  await lib.updateDraft(id, { shippingLabel: null });
  const v = await lib.getDraftView(id);
  assert.equal(v!.shippingLabel, null);
  assert.equal(v!.shippingAmount, null);
  assert.equal(v!.total, 10);
});

test("updateDraft: PATCHES — a field the caller omits keeps its value", async () => {
  // The editor's save body carries only the fields it edits, so a full replace
  // would silently null the draft's currency (changing the quote's currency) and
  // destroy its company/deal links on every unrelated edit.
  const id = await lib.createDraft(
    { currency: "EUR", companyName: "Acme", couponCode: "SAVE", customerKey: "a@b.com", items: [{ name: "X", quantity: 1, unitAmount: 5 }] },
    1,
  );
  await lib.updateDraft(id, { note: "just a note" });
  const v = await lib.getDraftView(id);
  assert.equal(v!.note, "just a note");
  assert.equal(v!.currency, "EUR", "omitted currency preserved");
  assert.equal(v!.companyName, "Acme", "omitted company preserved");
  assert.equal(v!.couponCode, "SAVE", "omitted coupon preserved");
  assert.equal(v!.customerKey, "a@b.com", "omitted customer preserved");
  assert.equal(v!.items.length, 1, "omitted items untouched");

  // An EXPLICIT null still clears — patch semantics, not "ignore falsy".
  await lib.updateDraft(id, { couponCode: null });
  assert.equal((await lib.getDraftView(id))!.couponCode, null);
});

test("updateDraft: refuses once the draft has left 'draft'", async () => {
  const id = await lib.createDraft({ items: [{ name: "X", quantity: 1, unitAmount: 10 }] }, 1);
  await lib.setDraftStatus(id, "sent", { wooOrderId: 5001 });
  // Editing a sent quote would make the CRM disagree with the real store order
  // the customer is about to pay.
  assert.equal(await lib.updateDraft(id, { items: [{ name: "Sneaky", quantity: 9, unitAmount: 1 }] }), false);
  const v = await lib.getDraftView(id);
  assert.equal(v!.items[0].name, "X", "lines unchanged");
});

test("setUserDraftStatus: can't reset a 'sending' draft (that would allow a second order)", async () => {
  const id = await lib.createDraft({ items: [{ name: "X", quantity: 1, unitAmount: 10 }] }, 1);
  assert.equal(await lib.claimDraftForSend(id), true);
  assert.equal(await lib.setUserDraftStatus(id, "draft"), false, "refused while sending");
  assert.equal((await lib.getDraftView(id))!.status, "sending");
  // Any other status change is fine.
  await lib.releaseDraftClaim(id);
  assert.equal(await lib.setUserDraftStatus(id, "cancelled"), true);
});

test("deleteDraft: refuses while 'sending' (would orphan the store order being created)", async () => {
  const id = await lib.createDraft({ items: [{ name: "X", quantity: 1, unitAmount: 10 }] }, 1);
  await lib.claimDraftForSend(id);
  assert.equal(await lib.deleteDraft(id), false, "refused mid-send");
  assert.ok(await lib.getDraftView(id), "still there");
  await lib.releaseDraftClaim(id);
  assert.equal(await lib.deleteDraft(id), true);
});

/** Back-date a draft's claim. `order_drafts` carries a BEFORE UPDATE trigger that
 * forces updated_at = now() (which is exactly what makes claim age trustworthy in
 * production), so ageing a row in a test has to go around it. */
async function ageClaim(id: number, ms: number, status = "sending") {
  const { sql } = await import("drizzle-orm");
  await db.execute(sql`ALTER TABLE order_drafts DISABLE TRIGGER order_drafts_touch_updated_at`);
  await db.execute(
    sql`UPDATE order_drafts SET status = ${status}, updated_at = now() - (${String(ms)} || ' milliseconds')::interval WHERE id = ${id}`,
  );
  await db.execute(sql`ALTER TABLE order_drafts ENABLE TRIGGER order_drafts_touch_updated_at`);
}

test("claimDraftForSend: reclaims a STALE 'sending' so a dead attempt isn't a dead end", async () => {
  const id = await lib.createDraft({ items: [{ name: "X", quantity: 1, unitAmount: 10 }] }, 1);
  assert.equal(await lib.claimDraftForSend(id), true);
  assert.equal(await lib.claimDraftForSend(id), false, "a fresh claim is exclusive");

  // Age the claim past the staleness window (an attempt that died).
  await ageClaim(id, lib.STALE_CLAIM_MS + 1000);
  assert.equal(await lib.claimDraftForSend(id), true, "stale claim is re-takeable");

  // But never once an order is linked — that would create a second one.
  await lib.linkDraftOrder(id, { wooOrderId: 7001 });
  await ageClaim(id, lib.STALE_CLAIM_MS + 1000);
  assert.equal(await lib.claimDraftForSend(id), false, "never re-sends a draft that already has an order");
});

test("setDraftStatus: advances lifecycle and records the woo order link (2b readiness)", async () => {
  const id = await lib.createDraft({ items: [{ name: "X", quantity: 1, unitAmount: 10 }] }, 1);
  await lib.setDraftStatus(id, "sent", { wooOrderId: 9001, payUrl: "https://store/pay/9001", sentAt: new Date() });
  const v = await lib.getDraftView(id);
  assert.equal(v!.status, "sent");
  assert.equal(v!.wooOrderId, 9001);
  assert.equal(v!.payUrl, "https://store/pay/9001");
});

test("listDraftViews: item counts, totals, customer names; status filter", async () => {
  await db.insert(schema.customerContact).values({ customerKey: "a@x.com", name: "Ada" });
  const a = await lib.createDraft({ customerKey: "a@x.com", items: [{ name: "P", quantity: 2, unitAmount: 10 }] }, 1);
  await lib.createDraft({ items: [{ name: "Q", quantity: 1, unitAmount: 5 }] }, 1);
  await lib.setDraftStatus(a, "sent");

  const all = await lib.listDraftViews();
  assert.equal(all.length, 2);
  const aRow = all.find((r) => r.id === a)!;
  assert.equal(aRow.customerName, "Ada");
  assert.equal(aRow.itemCount, 1);
  assert.equal(aRow.total, 20);

  const sent = await lib.listDraftViews({ status: "sent" });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, a);
});

test("deleteDraft: removes the draft and its items", async () => {
  const id = await lib.createDraft({ items: [{ name: "X", quantity: 1, unitAmount: 1 }] }, 1);
  await lib.deleteDraft(id);
  assert.equal(await lib.getDraftView(id), null);
  const remainingItems = await db.select().from(schema.orderDraftItems);
  assert.equal(remainingItems.filter((o) => o.draftId === id).length, 0, "no orphaned items");
});

/* ---------- store-send claim (ADR 0026 idempotency guard) ---------- */

test("claimDraftForSend: only ONE caller wins the claim (no double-create)", async () => {
  const id = await lib.createDraft({ items: [{ productId: 9, name: "P", quantity: 1, unitAmount: 5 }] }, 1);
  // Two concurrent claims — exactly one must succeed.
  const [a, b] = await Promise.all([lib.claimDraftForSend(id), lib.claimDraftForSend(id)]);
  assert.equal([a, b].filter(Boolean).length, 1, "exactly one claim wins");
  assert.equal((await lib.getDraftView(id))!.status, "sending");
  // A further claim on the now-'sending' draft is refused.
  assert.equal(await lib.claimDraftForSend(id), false, "already sending → not claimable");
});

test("releaseDraftClaim: returns a failed send to 'draft' so it can be retried", async () => {
  const id = await lib.createDraft({ items: [{ productId: 9, name: "P", quantity: 1, unitAmount: 5 }] }, 1);
  assert.equal(await lib.claimDraftForSend(id), true);
  await lib.releaseDraftClaim(id);
  assert.equal((await lib.getDraftView(id))!.status, "draft");
  assert.equal(await lib.claimDraftForSend(id), true, "claimable again after release");
});

test("linkDraftOrder: links the store order (→ 'sent') and blocks any re-send", async () => {
  const id = await lib.createDraft({ items: [{ productId: 9, name: "P", quantity: 1, unitAmount: 5 }] }, 1);
  await lib.claimDraftForSend(id);
  await lib.linkDraftOrder(id, { wooOrderId: 8899, payUrl: "https://shop/pay/8899" });
  const v = await lib.getDraftView(id);
  assert.equal(v!.status, "sent");
  assert.equal(v!.wooOrderId, 8899);
  assert.equal(v!.payUrl, "https://shop/pay/8899");
  // A linked/sent draft is never (re)claimable — no duplicate order.
  assert.equal(await lib.claimDraftForSend(id), false);
  await lib.releaseDraftClaim(id); // must NOT clobber a linked draft
  assert.equal((await lib.getDraftView(id))!.status, "sent");
});

test("claimDraftForSend: a cancelled/expired draft can never be sent", async () => {
  const id = await lib.createDraft({ items: [{ productId: 9, name: "P", quantity: 1, unitAmount: 5 }] }, 1);
  await lib.setDraftStatus(id, "cancelled");
  assert.equal(await lib.claimDraftForSend(id), false, "cancelled → not claimable");
  await lib.setDraftStatus(id, "expired");
  assert.equal(await lib.claimDraftForSend(id), false, "expired → not claimable");
});
