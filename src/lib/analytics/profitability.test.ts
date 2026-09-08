import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Net revenue must not double-deduct fully-refunded orders. A fully-refunded
 * order flips to status 'refunded' (outside PAID), so its sale never enters
 * gross; subtracting its refund too (as the refunds CARD total does) would push
 * net negative by the whole order value. The card still reports every refund;
 * only `net` uses the paid-only refund sum.
 */
let pg: PGlite;
let mod: typeof import("./deepdive");

before(async () => {
  const ctx = await installTestDb();
  pg = ctx.pg;
  mod = await import("./deepdive");
});

beforeEach(async () => {
  await resetTestDb();
  // A: clean completed sale. B: fully refunded (status flips to 'refunded').
  // C: completed with a partial refund.
  // The real woo_orders.id is a plain integer PK (no serial default), so ids
  // are supplied explicitly; org_id/project_id fall back to 'default'.
  await pg.query(`INSERT INTO woo_orders (id, status, total, discount_total, refunded_total, date_created, refunded_at) VALUES
    (1, 'completed', 100, 0, 0,   '2026-03-01', NULL),
    (2, 'refunded',  120, 0, 120, '2026-03-02', '2026-03-10'),
    (3, 'completed', 200, 0, 50,  '2026-03-03', '2026-03-11')`);
});

after(teardownTestDb);

test("net subtracts only refunds on orders counted in gross; card shows all refunds", async () => {
  const r = await mod.profitabilityTotals();
  // gross = 100 (A) + 200 (C) = 300; the fully-refunded order B is not in gross.
  // refunds CARD = 120 (B) + 50 (C) = 170 — every refund issued.
  assert.equal(r.refunds, 170);
  // net = gross - refunds ON PAID ORDERS ONLY = 300 - 50 = 250.
  // Old (buggy) net = 300 - 170 = 130, i.e. B double-counted → this asserts 250.
  assert.equal(r.net, 250);
});
