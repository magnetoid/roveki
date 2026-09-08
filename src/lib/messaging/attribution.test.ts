import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Last-touch click attribution. The invariants pinned here:
 *  - an order counts only within [click, click + N days)
 *  - the LATEST qualifying click wins, across campaigns AND automations
 *  - revenue nets refunds and floors at 0; unpaid statuses never count
 *  - conversions = distinct buyers / campaign sent count
 *
 * Runs against the REAL migrated schema (shared installTestDb fixture), not
 * hand-written DDL — so the seed INSERTs must satisfy every NOT NULL the
 * production tables carry (campaigns.channel/created_by, automation_actions
 * enrollment_id/customer_key/step_index/kind/payload), even though the
 * attribution queries never read them.
 */
let pg: PGlite;
let lib: typeof import("./attribution");

const T0 = new Date("2026-07-01T12:00:00Z");
const days = (n: number) => new Date(T0.getTime() + n * 86_400_000);

before(async () => {
  ({ pg } = await installTestDb());
  lib = await import("./attribution");
});

after(async () => {
  await teardownTestDb();
});

beforeEach(async () => {
  await resetTestDb();
});

const W = { windowDays: 5 };

async function seedCampaign(id: number, sent = 100) {
  await pg.query(
    `INSERT INTO campaigns (id, name, channel, created_by, sent_count) VALUES ($1, $2, 'email', 1, $3)`,
    [id, `C${id}`, sent],
  );
}
async function click(customer: string, at: Date, opts: { campaignId?: number; actionId?: number } = {}) {
  await pg.query(
    `INSERT INTO email_events (campaign_id, action_id, customer_key, type, created_at) VALUES ($1, $2, $3, 'click', $4)`,
    [opts.campaignId ?? null, opts.actionId ?? null, customer, at],
  );
}
async function order(id: number, customer: string, at: Date, total: number, opts: { status?: string; refunded?: number } = {}) {
  await pg.query(
    `INSERT INTO woo_orders (id, number, status, total, refunded_total, email_normalized, date_created)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, String(id), opts.status ?? "processing", total, opts.refunded ?? null, customer, at],
  );
}

test("order inside the window attributes; outside doesn't; boundary excluded", async () => {
  await seedCampaign(1);
  await click("a@x.com", T0, { campaignId: 1 });
  await order(10, "a@x.com", days(2), 50); // inside
  await order(11, "a@x.com", days(5), 40); // exactly click+5d → excluded (half-open window)
  const t = await lib.attributionForCampaign(1, W);
  assert.equal(t.orders, 1);
  assert.equal(Number(t.revenue), 50);
  assert.equal(t.buyers, 1);
});

test("last-touch: the later campaign click steals the order", async () => {
  await seedCampaign(1);
  await seedCampaign(2);
  await click("a@x.com", T0, { campaignId: 1 });
  await click("a@x.com", days(1), { campaignId: 2 });
  await order(10, "a@x.com", days(2), 100);
  assert.equal((await lib.attributionForCampaign(1, W)).orders, 0);
  assert.equal((await lib.attributionForCampaign(2, W)).orders, 1);
});

test("cross-surface: a later automation click beats the campaign click", async () => {
  await seedCampaign(1);
  await pg.query(
    `INSERT INTO automation_actions (id, automation_id, enrollment_id, customer_key, step_index, kind, payload)
     VALUES (77, 9, 1, 'a@x.com', 0, 'send', '{}'::jsonb)`,
  );
  await click("a@x.com", T0, { campaignId: 1 });
  await click("a@x.com", days(1), { actionId: 77 });
  await order(10, "a@x.com", days(2), 100);
  assert.equal((await lib.attributionForCampaign(1, W)).orders, 0, "campaign must lose the order");
  assert.equal((await lib.attributionForAction(77, W)).orders, 1);
  assert.equal((await lib.attributionForAutomation(9, W)).orders, 1);
  assert.equal(Number((await lib.attributionForAutomation(9, W)).revenue), 100);
});

test("refunds net against revenue and floor at zero; unpaid statuses excluded", async () => {
  await seedCampaign(1);
  await click("a@x.com", T0, { campaignId: 1 });
  await order(10, "a@x.com", days(1), 80, { refunded: 30 });
  await order(11, "a@x.com", days(1), 20, { refunded: 90 }); // over-refund → 0, still an order
  await order(12, "a@x.com", days(1), 999, { status: "cancelled" });
  const t = await lib.attributionForCampaign(1, W);
  assert.equal(t.orders, 2);
  assert.equal(Number(t.revenue), 50);
});

test("conversion = buyers / sent; grouped totals for the list page", async () => {
  await seedCampaign(1, 40);
  await seedCampaign(2, 10);
  await click("a@x.com", T0, { campaignId: 1 });
  await click("b@x.com", T0, { campaignId: 1 });
  await click("c@x.com", T0, { campaignId: 2 });
  await order(10, "a@x.com", days(1), 10);
  await order(11, "a@x.com", days(2), 15); // same buyer, second order
  await order(12, "b@x.com", days(1), 20);
  await order(13, "c@x.com", days(1), 30);
  const c1 = await lib.attributionForCampaign(1, W);
  assert.equal(c1.orders, 3);
  assert.equal(c1.buyers, 2);
  assert.equal(c1.conversionPct, 5); // 2/40
  const grouped = await lib.attributionForCampaigns([1, 2, 3], W);
  assert.equal(grouped.get(1)?.orders, 3);
  assert.equal(grouped.get(2)?.orders, 1);
  assert.equal(grouped.has(3), false);
});

test("attributedOrders lists newest first with the customer name joined", async () => {
  await seedCampaign(1);
  await pg.query(`INSERT INTO customer_metrics (customer_key, first_name, last_name) VALUES ('a@x.com', 'Ann', 'Lee')`);
  await click("a@x.com", T0, { campaignId: 1 });
  await order(10, "a@x.com", days(1), 25);
  await order(11, "a@x.com", days(2), 35);
  const { rows, total } = await lib.attributedOrders(1, { limit: 10 }, W);
  assert.equal(total, 2);
  assert.equal(rows[0].orderId, 11);
  assert.equal(rows[0].customerName, "Ann Lee");
  assert.equal(Number(rows[0].revenue), 35);
  assert.ok(rows[0].clickedAt instanceof Date);
});
