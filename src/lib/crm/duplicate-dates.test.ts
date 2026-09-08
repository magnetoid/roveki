import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Deciding which of two duplicate records to keep needs dates: which is the
 * older relationship, and which one is still being used. Feedback #33/#34.
 *
 * The account date is genuinely absent for most people — a guest checkout
 * creates no WooCommerce customer record — so the query returns both the
 * account date and the first-order date and the card says which one it is
 * showing. Silently presenting a first order as an account creation would be a
 * worse answer than an honest fallback.
 *
 * There is NO last-login. Customers do not sign in to this CRM, and Woo's
 * customer record has no such field, so last ORDER is what "are they still
 * active" can honestly be answered with.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let merge: typeof import("./merge");

before(async () => {
  ({ pg } = await installTestDb());
  merge = await import("./merge");
});
after(teardownTestDb);
beforeEach(resetTestDb);

const REGISTERED = "ada@example.com";
const GUEST = "ada@work.example.com";

/** Two records for one person, matched on a shared phone. One registered with
 *  the store, one has only ever checked out as a guest. */
async function seedDuplicatePair() {
  for (const key of [REGISTERED, GUEST]) {
    await pg.query(
      `INSERT INTO customer_metrics (customer_key, source, email, first_name, last_name,
                                     orders_count, paid_orders_count, total_spent, first_order_at, last_order_at)
       VALUES ($1, 'woo', $1, 'Ada', 'Byron', 2, 2, 200, $2::timestamptz, $3::timestamptz)`,
      [key, "2024-03-01T00:00:00Z", key === REGISTERED ? "2026-07-01T00:00:00Z" : "2025-01-05T00:00:00Z"],
    );
    await pg.query(`INSERT INTO customer_contact (customer_key, phone) VALUES ($1, '07700 900123')`, [key]);
  }
  // Only one of them registered.
  await pg.query(
    `INSERT INTO woo_customers (id, email, email_normalized, date_created)
     VALUES (1, $1, $1, '2023-11-20T00:00:00Z')`,
    [REGISTERED],
  );
}

test("each duplicate carries its account date and its last order", async () => {
  await seedDuplicatePair();
  const pairs = await merge.findDuplicateCandidates();
  assert.equal(pairs.length, 1, "the pair is found on the shared phone");

  const byKey = new Map([pairs[0].a, pairs[0].b].map((c) => [c.key, c]));
  const registered = byKey.get(REGISTERED)!;
  const guest = byKey.get(GUEST)!;

  assert.ok(registered.accountCreatedAt, "the registered one has a store account date");
  assert.equal(
    new Date(registered.accountCreatedAt!).toISOString().slice(0, 10),
    "2023-11-20",
    "…and it is the account date, not the first order",
  );
  assert.equal(guest.accountCreatedAt, null, "a guest checkout creates no account, so this is honestly null");
  assert.ok(guest.firstOrderAt, "…and the card falls back to the first order, which it does have");

  assert.equal(new Date(registered.lastOrderAt!).toISOString().slice(0, 10), "2026-07-01");
  assert.equal(
    new Date(guest.lastOrderAt!).toISOString().slice(0, 10),
    "2025-01-05",
    "the dormant record is visibly the dormant one — which is the point",
  );
});

test("the account date belongs to the right person", async () => {
  // Joined on email_normalized. A join that matched loosely would show one
  // duplicate's account date against the other, which is worse than showing
  // none: the whole purpose is telling the two records apart.
  await seedDuplicatePair();
  await pg.query(
    `INSERT INTO woo_customers (id, email, email_normalized, date_created)
     VALUES (2, 'someone.else@example.com', 'someone.else@example.com', '2020-01-01T00:00:00Z')`,
  );
  const pairs = await merge.findDuplicateCandidates();
  const dates = [pairs[0].a, pairs[0].b].map((c) => c.accountCreatedAt).filter(Boolean);
  assert.equal(dates.length, 1, "exactly one of the two has an account");
  assert.equal(new Date(dates[0]!).toISOString().slice(0, 10), "2023-11-20", "and it is not the unrelated customer's");
});
