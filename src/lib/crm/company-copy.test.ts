import test from "node:test";
import assert from "node:assert/strict";
import { companyCopy, type CompanyCopyInput } from "./company-copy";

const base: CompanyCopyInput = {
  contacts: 4,
  orders: 52,
  paidOrders: 48,
  openTasks: 2,
  openComplaints: 1,
  aov: "£370",
  lastOrderDate: "18 Aug 2026",
  hasForecast: true,
  churnRisk: 44,
  scoredContacts: 1,
  openDeals: 1,
  openDealValue: "£4,200",
  totalDeals: 2,
};

test("the KPI captions name the two different bases the band mixes", () => {
  const c = companyCopy(base);
  assert.equal(c.ordersSub, "48 of 52 paid · 2 open tasks");
  assert.equal(c.spendSub, "AOV £370 · paid orders only, ex-VAT");
  assert.match(c.revenueCaption, /will not add up to it/);
});

test("an empty queue is omitted, never reported as a zero", () => {
  const c = companyCopy({ ...base, openTasks: 0, openComplaints: 0 });
  assert.equal(c.ordersSub, "48 of 52 paid");
  assert.doesNotMatch(c.ordersSub, /task/);
  assert.doesNotMatch(c.churnSub, /complaint/);
});

test("the churn caption carries its denominator, so 44% over 1 of 4 is not read as the account", () => {
  assert.equal(companyCopy(base).churnSub, "avg of 1 of 4 contacts · 1 open complaint");
  assert.equal(
    companyCopy({ ...base, scoredContacts: 4, openComplaints: 0 }).churnSub,
    "avg of all 4 contacts",
  );
});

test("an unscored account asks for a recompute instead of showing a denominator", () => {
  const c = companyCopy({ ...base, churnRisk: null, scoredContacts: 0 });
  assert.equal(c.churnSub, "no churn scores yet — run a recompute");
  assert.doesNotMatch(c.churnSub, /avg/);
});

test("a scored-count of zero cannot claim an average even if a risk number arrives", () => {
  // AVG() over zero non-null rows is NULL, so this pairing should not happen —
  // but if it ever does, the caption must not divide by nobody.
  assert.equal(companyCopy({ ...base, scoredContacts: 0 }).churnSub, "no churn scores yet — run a recompute");
});

test("an account with no paid orders states that rather than quoting an AOV", () => {
  const c = companyCopy({ ...base, orders: 3, paidOrders: 0, aov: null });
  assert.equal(c.ordersSub, "0 of 3 paid · 2 open tasks");
  assert.equal(c.spendSub, "no paid orders yet · ex-VAT, net of refunds");
  assert.doesNotMatch(c.spendSub, /AOV/);
});

test("an account with nothing on record says so in every cell that would read zero", () => {
  const c = companyCopy({
    ...base,
    orders: 0,
    paidOrders: 0,
    openTasks: 0,
    aov: null,
    lastOrderDate: null,
    hasForecast: false,
    openDeals: 0,
    totalDeals: 0,
  });
  assert.equal(c.ordersSub, "no orders on record");
  assert.equal(c.lastOrderSub, "no orders on record");
  assert.equal(c.predictedSub, "no forecast yet — run a recompute");
  assert.equal(c.revenueEmpty, "No completed or processing orders in the last 12 months.");
  assert.equal(c.brandEmpty, "No purchases yet.");
  assert.equal(c.dealsEmpty, "No deals on this account.");
  assert.equal(c.dealsMeta, "none yet");
});

test("empty-state wording is always available, because only the data can decide it applies", () => {
  const c = companyCopy(base);
  assert.equal(c.revenueEmpty, "No completed or processing orders in the last 12 months.");
  assert.equal(c.brandEmpty, "No purchases yet.");
  assert.equal(c.dealsEmpty, "No deals on this account.");
});

test("deals that all closed report nothing open rather than reading as an absent panel", () => {
  const c = companyCopy({ ...base, openDeals: 0, openDealValue: "£0" });
  assert.equal(c.dealsMeta, "nothing open", "the rows still render — they are just all terminal");
});

test("singulars are grammatical", () => {
  const c = companyCopy({
    ...base,
    contacts: 1,
    orders: 1,
    paidOrders: 1,
    openTasks: 1,
    openComplaints: 1,
    scoredContacts: 1,
  });
  assert.equal(c.ordersSub, "1 of 1 paid · 1 open task");
  assert.equal(c.churnSub, "avg of all 1 contact · 1 open complaint");
  assert.match(c.membersBasis, /^1 contact · /);
});

test("every cell of the band carries an explainer (ADR 0011)", () => {
  const c = companyCopy(base);
  for (const sub of [c.contactsSub, c.ordersSub, c.spendSub, c.lastOrderSub, c.predictedSub, c.churnSub]) {
    assert.ok(sub.length > 0, "no cell may render a bare number with nothing saying what it is measured on");
  }
  assert.match(c.contactsSub, /order billing/);
  assert.match(c.dealsCaption, /not yet won or lost/);
});

test("the members basis line names what each column is measured on", () => {
  const c = companyCopy(base);
  assert.equal(
    c.membersBasis,
    "4 contacts · orders count every status; spend is paid-only and ex-VAT, biggest spender first.",
  );
});

test("thousands are grouped so a large account does not read as a bare digit run", () => {
  const c = companyCopy({ ...base, contacts: 1200, orders: 24_500, paidOrders: 23_100, scoredContacts: 900 });
  assert.match(c.ordersSub, /23,100 of 24,500 paid/);
  assert.match(c.churnSub, /avg of 900 of 1,200 contacts/);
});

test("with the store off, the contacts and activity captions do not mention orders", () => {
  const off = companyCopy({ ...base, store: false });
  assert.equal(off.contactsSub, "grouped by their company");
  assert.doesNotMatch(off.activityCaption, /order/i);
  const on = companyCopy(base);
  assert.equal(on.contactsSub, "grouped by the company on their order billing");
  assert.equal(on.activityCaption, "Newest first across orders, shared notes, deals, messages and tasks for every member.");
});
