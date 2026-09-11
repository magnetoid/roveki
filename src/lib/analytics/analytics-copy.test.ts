import test from "node:test";
import assert from "node:assert/strict";
import {
  acquisitionFinding,
  assistedCaption,
  crossSellCaption,
  customersFinding,
  discountRate,
  draftFunnelCaption,
  moneyFinding,
  monthLabel,
  productsFinding,
  rfmGridCaption,
} from "./analytics-copy";

/**
 * The four section findings on /analytics are computed, not written (ADR 0016).
 * These tests exist to pin the two things that make that worth doing: the copy
 * must state the real arithmetic, and it must DEGRADE — no comparison window,
 * no cohort old enough, no orders at all — instead of inventing a claim.
 */

const money = {
  net: 184_610,
  netPrior: 164_240,
  netLabel: "£184,610",
  gross: 191_240,
  discounts: 14_180,
  grossPrior: 170_100,
  discountsPrior: 8_670,
  comparePhrase: "the previous period",
};

test("discountRate is a tenth of a percent, and absent rather than zero when gross is", () => {
  assert.equal(discountRate(14_180, 191_240), 7.4);
  assert.equal(discountRate(0, 191_240), 0);
  assert.equal(discountRate(0, 0), null);
  assert.equal(discountRate(50, -10), null);
});

test("money: discounts outgrowing revenue is named, with both rates", () => {
  const f = moneyFinding(money);
  assert.equal(f.lead, "Net revenue is up 12.4%,");
  assert.match(f.rest, /^but discounts grew twice as fast — 7\.4% of gross, against 5\.1% in the previous period\.$/);
});

test("money: with no comparison window it states the level and stops", () => {
  const f = moneyFinding({ ...money, netPrior: null, grossPrior: null, discountsPrior: null });
  assert.equal(f.lead, "Net revenue is £184,610.");
  assert.match(f.rest, /Discounts are 7\.4% of gross\./);
  // The thing it must never do: imply a prior period.
  assert.doesNotMatch(f.rest, /previous period|last year|against/);
});

test("money: a move inside the flat band is flat, not a fake trend", () => {
  const f = moneyFinding({ ...money, net: 164_900, netPrior: 164_240 });
  assert.match(f.lead, /^Net revenue is flat/);
});

test("money: discounts falling faster than revenue reads as such", () => {
  const f = moneyFinding({ ...money, discounts: 4_000, discountsPrior: 8_670 });
  assert.match(f.rest, /^and discounts fell faster —/);
});

test("money: an empty range says so instead of printing 0%", () => {
  const f = moneyFinding({
    net: 0,
    netPrior: null,
    netLabel: "£0",
    gross: 0,
    discounts: 0,
    grossPrior: null,
    discountsPrior: null,
    comparePhrase: "the previous period",
  });
  assert.equal(f.lead, "No paid revenue in this range.");
});

test("assisted caption degrades when there is nothing to split", () => {
  assert.match(assistedCaption({ assistedPct: 31, assistedRevenue: 57_230, organicRevenue: 127_380 }), /^31% of paid revenue/);
  assert.equal(
    assistedCaption({ assistedPct: 0, assistedRevenue: 0, organicRevenue: 0 }),
    "No paid orders in this range, so there is no split to draw.",
  );
});

test("draft funnel: the two drop-offs are named separately", () => {
  assert.equal(
    draftFunnelCaption({ created: 312, sent: 264, paid: 218 }),
    "70% of drafts reach payment. Loss is even across both steps — 48 never sent, 46 sent but unpaid.",
  );
  assert.match(draftFunnelCaption({ created: 100, sent: 60, paid: 58 }), /concentrated before send/);
  assert.match(draftFunnelCaption({ created: 100, sent: 98, paid: 40 }), /concentrated after send/);
  assert.equal(draftFunnelCaption({ created: 0, sent: 0, paid: 0 }), "No order drafts were created in this range.");
  assert.equal(
    draftFunnelCaption({ created: 5, sent: 5, paid: 5 }),
    "Every draft created in this range reached payment.",
  );
});

test("monthLabel handles both the stored and the charted month key", () => {
  assert.equal(monthLabel("2025-02"), "Feb 25");
  assert.equal(monthLabel("25-02"), "Feb 25");
  assert.equal(monthLabel("nonsense"), "nonsense");
  assert.equal(monthLabel("2025-13"), "2025-13");
});

const months = [
  { x: "25-02", y: 120 },
  { x: "25-03", y: 118 },
  { x: "25-04", y: 96 },
  { x: "25-05", y: 94 },
  { x: "25-06", y: 92 },
  { x: "25-07", y: 90 },
];

test("acquisition: the trend is measured, and the cohorts are named — never 'a year ago'", () => {
  const f = acquisitionFinding({
    months,
    cohorts: [
      { label: "2025-02", m3: 0.41 },
      { label: "2025-03", m3: 0.47 },
      { label: "2025-04", m3: 0.54 },
      { label: "2025-06", m3: null },
    ],
  });
  assert.equal(f.lead, "Acquisition has been falling across Feb 25 – Jul 25.");
  assert.equal(
    f.rest,
    "Retention is improving: month-3 is 54% for the Apr 25 cohort, against 41% for Feb 25.",
  );
  // retentionCohorts() only reaches back eleven months, so the mockup's
  // year-on-year claim has no data behind it and must not appear.
  assert.doesNotMatch(f.rest, /year/);
});

test("acquisition: no cohort old enough says so rather than printing a dash", () => {
  const f = acquisitionFinding({ months, cohorts: [{ label: "2026-07", m3: null }] });
  assert.equal(f.rest, "No cohort is old enough yet for a month-3 retention figure.");
});

test("acquisition: an empty range has no trend to report", () => {
  const f = acquisitionFinding({ months: [], cohorts: [] });
  assert.equal(f.lead, "No first-time customers were won in this range.");
  assert.equal(f.rest, "No cohort is old enough yet for a month-3 retention figure.");
});

test("products: concentration and repeat, because margin is not computable", () => {
  const f = productsFinding([
    { product: "Hydra-Peel Refill 200ml", units: 3_180, revenue: 38_160, repeat: 68 },
    { product: "Clarity Serum 30ml", units: 2_040, revenue: 30_600, repeat: 71 },
  ]);
  assert.equal(f.lead, "Hydra-Peel Refill 200ml carries 55% of the top ten's revenue on 61% of its units.");
  assert.match(f.rest, /Clarity Serum 30ml is the most re-bought line at 71%\./);
  assert.doesNotMatch(`${f.lead} ${f.rest}`, /margin/i);
});

test("products: an empty range has no product to name", () => {
  assert.deepEqual(productsFinding([]), { lead: "No product sold in this range.", rest: "" });
});

test("cross-sell caption explains what latent revenue is made of", () => {
  assert.match(crossSellCaption({ pairs: 12, latentLabel: "£31,400" }), /accounts that hold the anchor but not the partner/);
  assert.match(crossSellCaption({ pairs: 3, latentLabel: null }), /cannot be estimated/);
  assert.equal(crossSellCaption({ pairs: 0, latentLabel: null }), "No pair clears the reliability floor yet.");
});

test("customers: the drifting clause drops when nothing is drifting", () => {
  const some = customersFinding({ cantLose: 184, drifting: 7, total: 2_200 });
  assert.match(some.lead, /^184 accounts ordered inside 30 days/);
  assert.equal(some.rest, "7 of them are already flagged overdue for a reorder.");

  const none = customersFinding({ cantLose: 184, drifting: 0, total: 2_200 });
  assert.equal(none.rest, "");
});

test("customers: an unbanded base says so rather than claiming zero VIPs", () => {
  assert.match(customersFinding({ cantLose: 0, drifting: 0, total: 0 }).lead, /No customer has been banded yet\./);
  assert.match(customersFinding({ cantLose: 0, drifting: 0, total: 900 }).rest, /all 900 banded customers/);
});

test("rfm caption points at the cell that costs money, and at its absence", () => {
  assert.equal(
    rfmGridCaption({ lapsedFrequent: 42, total: 2_200 }),
    "Bottom-right is the expensive cell: 42 frequent buyers who have not ordered in 90 days.",
  );
  assert.match(rfmGridCaption({ lapsedFrequent: 0, total: 2_200 }), /^The expensive bottom-right cell is empty/);
  assert.match(rfmGridCaption({ lapsedFrequent: 0, total: 0 }), /^No customer has been banded yet/);
});
