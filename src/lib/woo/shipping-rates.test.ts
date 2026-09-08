import { test } from "node:test";
import assert from "node:assert/strict";
import { collectZoneRates, parseRateCost, toRates } from "./shipping-rates";

/**
 * Reading the store's own shipping rates (read-only) so a quote can carry a real
 * delivery line. The store stays the pricing authority — the CRM only relays the
 * operator's choice — so a rate we can't resolve to a number must come back with
 * NO amount rather than a guess: a wrong shipping price becomes a wrong charge on
 * a real customer's card.
 */

test("parseRateCost takes plain numbers and refuses formulas", () => {
  assert.equal(parseRateCost("4.95"), 4.95);
  assert.equal(parseRateCost(" 10 "), 10);
  assert.equal(parseRateCost("0"), 0);
  // WooCommerce allows cost formulas, which need a cart to evaluate.
  assert.equal(parseRateCost("10 + 2 * [qty]"), null);
  assert.equal(parseRateCost("[qty] * 3"), null);
  assert.equal(parseRateCost(""), null);
  assert.equal(parseRateCost(undefined), null);
});

test("toRates flattens a zone's enabled methods, resolving costs where it can", () => {
  const rates = toRates({ id: 2, name: "UK mainland" }, [
    { instance_id: 7, title: "Standard delivery", enabled: true, method_id: "flat_rate", settings: { cost: { value: "4.95" } } },
    { instance_id: 8, title: "Free over £50", enabled: true, method_id: "free_shipping" },
    { instance_id: 9, title: "By weight", enabled: true, method_id: "flat_rate", settings: { cost: { value: "2 * [qty]" } } },
    { instance_id: 10, title: "Retired", enabled: false, method_id: "flat_rate", settings: { cost: { value: "1" } } },
  ]);

  assert.equal(rates.length, 3, "disabled methods are not offered");
  assert.deepEqual(
    rates.map((r) => [r.key, r.label, r.amount, r.free]),
    [
      ["2:7", "Standard delivery", 4.95, false],
      ["2:8", "Free over £50", 0, true],
      ["2:9", "By weight", null, false], // formula → operator supplies the number
    ],
  );
  assert.equal(rates[0].zone, "UK mainland", "grouped by zone in the picker");
});

test("toRates gives duplicate labels across zones DISTINCT keys", () => {
  // WooCommerce's per-instance title defaults to the method title, so "Flat rate"
  // in several zones is the DEFAULT setup, not an edge case. The picker selects
  // by key; if identity came from the label it would resolve to whichever zone
  // came first and charge that zone's price.
  const uk = toRates({ id: 1, name: "UK" }, [
    { instance_id: 3, title: "Flat rate", enabled: true, method_id: "flat_rate", settings: { cost: { value: "4.95" } } },
  ]);
  const eu = toRates({ id: 2, name: "Europe" }, [
    { instance_id: 4, title: "Flat rate", enabled: true, method_id: "flat_rate", settings: { cost: { value: "14.95" } } },
  ]);
  assert.equal(uk[0].label, eu[0].label, "same label — this is the normal case");
  assert.notEqual(uk[0].key, eu[0].key, "but distinct identities");
  assert.equal(uk[0].amount, 4.95);
  assert.equal(eu[0].amount, 14.95);
});

test("toRates won't price a flat rate that has per-shipping-class costs", () => {
  // Such a rate charges the headline cost PLUS a class cost per product class,
  // which needs the basket. Quoting the headline as the whole price undercharges.
  const [r] = toRates({ id: 1, name: "UK" }, [
    {
      instance_id: 5,
      title: "By class",
      enabled: true,
      method_id: "flat_rate",
      settings: { cost: { value: "3.00" }, class_cost_42: { value: "2.50" } },
    },
  ]);
  assert.equal(r.amount, null, "shown as 'price varies' so the operator supplies the real figure");
});

test("toRates surfaces a free-shipping CONDITION rather than promising free", () => {
  // We can't evaluate "orders over £50" without a basket, so the operator must
  // see the condition — otherwise a £20 quote gets free delivery it wouldn't get
  // at checkout.
  const [r] = toRates({ id: 1, name: "UK" }, [
    {
      instance_id: 6,
      title: "Free shipping",
      enabled: true,
      method_id: "free_shipping",
      settings: { requires: { value: "min_amount" }, min_amount: { value: "50" } },
    },
  ]);
  assert.equal(r.free, true);
  assert.equal(r.condition, "orders over 50");
});

test("toRates falls back to a sensible label when a method has no title", () => {
  const [r] = toRates({ id: 0, name: "Everywhere else" }, [
    { instance_id: 1, enabled: true, method_id: "local_pickup", method_title: "Local pickup", settings: {} },
  ]);
  assert.equal(r.label, "Local pickup");
  assert.equal(r.amount, null, "no cost configured → no amount claimed");
});

/**
 * Deep sweep 2026-08-01: the zone walk has a 15s deadline, and hitting it
 * `break`s out and returns the half-filled list as a NORMAL SUCCESS — which
 * `cached()` then pinned for ten minutes.
 *
 * The module already refuses to cache a thrown error, and says why: "Caching a
 * failure would freeze the picker empty for ten minutes... quietly pushing every
 * operator to hand-type delivery amounts." The deadline break walked straight
 * through that guard. In the commonest shape it is worse than partial: Woo lists
 * zone 0 ("locations not covered by your other zones") first and it usually has
 * no methods, so breaking after one zone cached an EMPTY list — exactly the
 * state that comment forbids — while the editor promises the operator "every
 * rate your store has configured".
 *
 * The clock is injected because that is the only way to reach the truncation
 * path deterministically: through the real clock it needs either a 15-second
 * test or a timing race, which is exactly why nobody had covered it.
 */
const METHOD = { id: 9, method_id: "flat_rate", title: "Flat", enabled: true, settings: { cost: { value: "4.95" } } };
const ZONES = [
  { id: 0, name: "Everywhere else" },
  { id: 1, name: "UK mainland" },
  { id: 2, name: "Highlands" },
];

/** A clock that advances `stepMs` on every read. */
function fakeClock(stepMs: number) {
  let t = 1_000_000;
  return () => {
    const v = t;
    t += stepMs;
    return v;
  };
}

test("a completed walk reports complete, with every zone's rates", async () => {
  const r = await collectZoneRates(ZONES, async () => [METHOD], { budgetMs: 15_000, now: fakeClock(10) });
  assert.equal(r.complete, true);
  assert.equal(r.rates.length, 3, "one rate per zone");
});

test("a walk that runs out of time reports INCOMPLETE, not a short list", async () => {
  // 6s per zone against a 15s budget: zones 0 and 1 land, zone 2 doesn't.
  const r = await collectZoneRates(ZONES, async () => [METHOD], { budgetMs: 15_000, now: fakeClock(6_000) });
  assert.equal(r.complete, false, "this is the whole defect — it used to be indistinguishable from a finished walk");
  assert.ok(r.rates.length < 3, "and it genuinely is missing zones");
});

test("truncating on the FIRST zone is reported, not returned as an empty store", async () => {
  // Woo lists zone 0 first and it usually has no methods, so this is the shape
  // that cached an EMPTY picker for ten minutes — the state the module's own
  // comment says must never be cached.
  const r = await collectZoneRates(ZONES, async () => [METHOD], { budgetMs: 0, now: fakeClock(1) });
  assert.equal(r.complete, false);
  assert.deepEqual(r.rates, [], "empty AND flagged — an empty complete walk means something different");
});

test("a store with no zones is a complete walk, not a truncated one", async () => {
  // Empty-because-there-is-nothing must stay cacheable; only empty-because-we-
  // ran-out is the failure. Conflating them would disable the cache entirely on
  // a store that simply has no zones configured.
  const r = await collectZoneRates([], async () => [METHOD], { budgetMs: 15_000, now: fakeClock(10) });
  assert.equal(r.complete, true);
  assert.deepEqual(r.rates, []);
});
