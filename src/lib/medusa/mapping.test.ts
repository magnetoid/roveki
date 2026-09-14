import { test } from "node:test";
import assert from "node:assert/strict";
import { address, amount, orderStatus } from "./sync/shared";

/**
 * Medusa and WooCommerce disagree about how an order describes itself, and the
 * mirror holds one shape, so every disagreement is a decision (ADR 0030). These
 * pin the decisions, because each one is invisible at the call site and wrong
 * in a way that only shows up as a wrong number on a dashboard weeks later.
 */

test("cancelled beats everything else an order might also be", () => {
  // A cancelled order that was captured and fulfilled before being cancelled is
  // still cancelled. Reading payment first would have counted it as revenue.
  assert.equal(
    orderStatus({ status: "completed", payment_status: "captured", fulfillment_status: "fulfilled", canceled_at: "2026-09-01T00:00:00Z" }),
    "cancelled",
  );
  assert.equal(orderStatus({ status: "canceled" }), "cancelled");
});

test("refunds outrank fulfilment — the money came back whatever the parcel did", () => {
  assert.equal(orderStatus({ payment_status: "refunded", fulfillment_status: "fulfilled" }), "refunded");
  assert.equal(
    orderStatus({ payment_status: "partially_refunded", fulfillment_status: "delivered" }),
    "partially-refunded",
  );
});

test("fulfilment, then payment, then pending", () => {
  assert.equal(orderStatus({ fulfillment_status: "fulfilled", payment_status: "captured" }), "completed");
  assert.equal(orderStatus({ fulfillment_status: "delivered" }), "completed");
  assert.equal(orderStatus({ payment_status: "captured" }), "processing");
  assert.equal(orderStatus({ payment_status: "authorized" }), "on-hold");
  assert.equal(orderStatus({ payment_status: "not_paid" }), "pending");
  assert.equal(orderStatus({}), "pending");
});

test("an absent amount stays null and never becomes zero", () => {
  // The distinction is load-bearing: null means "Medusa did not tell us", zero
  // means "this order was free". Averages, margin and refund totals all read
  // these differently, and a null silently coerced to 0 drags every average
  // down without failing anything.
  assert.equal(amount(null), null);
  assert.equal(amount(undefined), null);
  assert.equal(amount(Number.NaN), null);
  assert.equal(amount(0), "0.0000");
});

test("amounts are major units, four decimal places, matching the mirror's column", () => {
  // Medusa v2 serialises major units (10.5 is ten pounds fifty). v1 used
  // integer minor units, and reading a v1 store with this would inflate every
  // total a hundredfold — which is why the connector is v2-only.
  assert.equal(amount(10.5), "10.5000");
  assert.equal(amount(1234.5678), "1234.5678");
  assert.equal(amount(-4.25), "-4.2500", "a refund line stays negative");
});

test("an address maps onto the shape the mirror already holds, and drops empties", () => {
  assert.deepEqual(
    address({
      first_name: "Ada",
      last_name: " Lovelace ",
      company: "",
      address_1: "1 Marylebone Rd",
      address_2: null,
      city: "London",
      province: "Greater London",
      postal_code: "NW1 5LS",
      country_code: "gb",
      phone: "  ",
    }),
    {
      first_name: "Ada",
      last_name: "Lovelace",
      address_1: "1 Marylebone Rd",
      city: "London",
      state: "Greater London",
      postcode: "NW1 5LS",
      country: "GB",
    },
  );
});

test("no address at all is null, not an empty object", () => {
  // An empty object would look like "we have an address" to every caller that
  // checks for presence before deciding whether to ask the customer for one.
  assert.equal(address(null), null);
  assert.equal(address(undefined), null);
  assert.equal(address({ company: "  " }), null);
});
