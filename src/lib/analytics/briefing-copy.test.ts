import test from "node:test";
import assert from "node:assert/strict";
import { briefingHeadline, pctChange } from "./briefing-copy";

const base = {
  revenueCurrent: 191_240,
  revenuePrior: 170_100,
  returningOrders: 1_096,
  newOrders: 386,
  newCustomersCurrent: 214,
  newCustomersPrior: 221,
  windowDays: 90,
};

test("pctChange keeps one decimal and refuses to divide by an empty prior", () => {
  assert.equal(pctChange(191_240, 170_100), 12.4);
  assert.equal(pctChange(90, 100), -10);
  // No prior period is "no basis for comparison", NOT infinite growth.
  assert.equal(pctChange(500, 0), null);
});

test("a clear rise carried by the reorder base reads as the design's headline", () => {
  const h = briefingHeadline(base);
  assert.equal(h.direction, "up");
  assert.equal(h.pct, 12.4);
  assert.equal(h.movePhrase, "is up 12.4%");
  assert.equal(h.carriedBy, "carried by returning customers");
  // 214 vs 221 is -3.2%, outside the flat band, so it must be named.
  assert.equal(h.acquisition, "New-customer orders are down 3.2%.");
  assert.match(h.support, /1,096 of 1,482 orders \(74%\)/);
});

test("a sub-1% move is called flat rather than dressed up as a trend", () => {
  const h = briefingHeadline({ ...base, revenueCurrent: 170_800, revenuePrior: 170_100 });
  assert.equal(h.direction, "flat");
  assert.equal(h.movePhrase, "is flat");
  // Nothing "carried" a period that did not move.
  assert.equal(h.carriedBy, null);
});

test("an even new/returning split claims no driver", () => {
  const h = briefingHeadline({ ...base, returningOrders: 500, newOrders: 500 });
  assert.equal(h.direction, "up");
  assert.equal(h.carriedBy, null, "50/50 is not a story");
});

test("a new-customer-led period attributes the rise to acquisition", () => {
  const h = briefingHeadline({
    ...base,
    returningOrders: 300,
    newOrders: 900,
    newCustomersCurrent: 400,
    newCustomersPrior: 221,
  });
  assert.equal(h.carriedBy, "carried by new customers");
  assert.equal(h.acquisition, "New-customer orders are up 81%.");
  assert.match(h.support, /widening/);
});

test("an empty prior window degrades to plain language, never to a fake number", () => {
  const h = briefingHeadline({ ...base, revenuePrior: 0, newCustomersPrior: 0 });
  assert.equal(h.pct, null);
  assert.equal(h.direction, "flat");
  assert.equal(h.movePhrase, "has no prior period to compare against");
  assert.match(h.acquisition, /no prior period/);
});

test("a store with no orders at all produces no order-split claim", () => {
  const h = briefingHeadline({ ...base, returningOrders: 0, newOrders: 0 });
  assert.equal(h.carriedBy, null);
  assert.doesNotMatch(h.support, /orders \(/);
});
