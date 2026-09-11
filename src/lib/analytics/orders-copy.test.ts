import test from "node:test";
import assert from "node:assert/strict";
import { draftsAnswer, ordersAnswer, type OrdersAnswerInput } from "./orders-copy";

const base: OrdersAnswerInput = {
  shown: 1_482,
  inScope: 1_482,
  activeFilters: [],
  paidMoney: "£184,610",
  paidStatusLabels: ["Completed", "Processing"],
  failed: 4,
  onHold: 6,
  refunded: 2,
};

test("the unfiltered book leads with its size, its paid money and what needs attention", () => {
  const a = ordersAnswer(base);
  assert.equal(a.empty, false);
  assert.equal(a.clearable, false);
  assert.equal(a.leadStrong, "1,482 orders · £184,610 paid.");
  assert.equal(a.leadRest, "12 need attention — 4 failed payments, 6 on hold and 2 refunded.");
});

test("the money says which statuses it counts, and the charter is always stated", () => {
  const a = ordersAnswer(base);
  assert.equal(a.basis, "“Paid” counts completed and processing orders only. Orders are managed in the store; this view is read-only.");
});

test("with no money on the screen there is nothing to qualify", () => {
  const a = ordersAnswer({ ...base, paidMoney: null });
  assert.equal(a.leadStrong, "1,482 orders.");
  assert.equal(a.basis, "Orders are managed in the store; this view is read-only.");
});

test("an empty attention queue is a verdict, not three zeros", () => {
  const a = ordersAnswer({ ...base, failed: 0, onHold: 0, refunded: 0 });
  assert.equal(a.leadRest, "Nothing needs attention.");
  assert.doesNotMatch(a.leadRest, /0/);
});

test("a single kind of trouble states itself rather than restating its own count", () => {
  const a = ordersAnswer({ ...base, failed: 0, onHold: 0, refunded: 3 });
  assert.equal(a.leadRest, "3 refunded need attention.");
});

test("singulars are grammatical", () => {
  const a = ordersAnswer({ ...base, shown: 1, inScope: 1, failed: 1, onHold: 0, refunded: 0 });
  assert.equal(a.leadStrong, "1 order · £184,610 paid.");
  assert.equal(a.leadRest, "1 failed payment needs attention.");
});

test("two kinds of trouble are summed and listed", () => {
  const a = ordersAnswer({ ...base, failed: 1, onHold: 1, refunded: 0 });
  assert.equal(a.leadRest, "2 need attention — 1 failed payment and 1 on hold.");
});

test("a filtered view describes the slice and drops the attention clause and the money", () => {
  const a = ordersAnswer({ ...base, shown: 4, activeFilters: ["status Failed"] });
  assert.equal(a.leadStrong, "4 orders.");
  assert.equal(a.leadRest, "Filtered by status Failed.");
  assert.equal(a.clearable, true);
  assert.doesNotMatch(a.leadStrong, /paid/);
  assert.doesNotMatch(a.leadRest, /need attention/);
});

test("several filters are listed in reading order", () => {
  const a = ordersAnswer({
    ...base,
    shown: 12,
    activeFilters: ["a search for “rachel”", "an order-date range", "“Kingsway Skin Studio”"],
  });
  assert.equal(a.leadRest, "Filtered by a search for “rachel”, an order-date range and “Kingsway Skin Studio”.");
});

test("a filter that matches nothing says what to do about it", () => {
  const a = ordersAnswer({ ...base, shown: 0, activeFilters: ["status Refunded"] });
  assert.equal(a.leadStrong, "No orders match.");
  assert.match(a.leadRest, /Nothing matches status Refunded/);
  assert.match(a.leadRest, /clear them to see every order/);
  assert.equal(a.empty, false);
});

test("an unsynced store is unstarted, not a book of zero", () => {
  const a = ordersAnswer({
    shown: 0,
    inScope: 0,
    activeFilters: [],
    paidMoney: null,
    paidStatusLabels: ["Completed", "Processing"],
    failed: 0,
    onHold: 0,
    refunded: 0,
  });
  assert.equal(a.empty, true);
  assert.equal(a.leadStrong, "No orders yet.");
  assert.equal(a.leadRest, "Nothing has been imported from your WooCommerce store.");
  // The "run a sync" instruction lives in the empty table, not here — one screen
  // should not say it twice.
  assert.doesNotMatch(a.leadRest, /Settings/);
  assert.equal(a.clearable, false);
});

test("orders with no status still count as a book, so the page never claims to be unstarted", () => {
  // inScope comes from a GROUP BY that skips NULL statuses; `shown` does not.
  const a = ordersAnswer({ ...base, shown: 3, inScope: 0, paidMoney: null, failed: 0, onHold: 0, refunded: 0 });
  assert.equal(a.empty, false);
  assert.equal(a.leadStrong, "3 orders.");
});

test("the in-progress view says the store has not seen these orders", () => {
  const a = draftsAnswer(14);
  assert.equal(a.leadStrong, "14 orders being built in the CRM.");
  assert.match(a.leadRest, /exist only here/);
});

test("an empty in-progress view explains what would live there", () => {
  const a = draftsAnswer(0);
  assert.equal(a.leadStrong, "Nothing in progress.");
  assert.match(a.leadRest, /until you create them in the store/);
});

test("one draft is one order", () => {
  assert.equal(draftsAnswer(1).leadStrong, "1 order being built in the CRM.");
});
