import { test } from "node:test";
import assert from "node:assert/strict";
import { parseGeneratedSegment } from "./generate";

test("parses a clean model response", () => {
  const text = '{"name":"VIP quiet 60d","category":"lifecycle","criteria":{"match":"all","conditions":[{"field":"frequencyBand","op":"eq","value":"frequent_vip"},{"field":"recencyDays","op":"gte","value":60}]}}';
  const g = parseGeneratedSegment(text);
  assert.equal(g.name, "VIP quiet 60d");
  assert.equal(g.category, "lifecycle");
  assert.equal(g.criteria.match, "all");
  assert.equal(g.criteria.conditions.length, 2);
});

test("strips ```json fences and prose around the JSON", () => {
  const text = "Here you go:\n```json\n{\"name\":\"High spend\",\"category\":\"value\",\"criteria\":{\"match\":\"all\",\"conditions\":[{\"field\":\"spentInLastDays\",\"op\":\"gte\",\"days\":90,\"value\":2000}]}}\n```\nHope that helps!";
  const g = parseGeneratedSegment(text);
  assert.equal(g.criteria.conditions[0].field, "spentInLastDays");
  assert.equal(g.criteria.conditions[0].days, 90);
});

test("drops disallowed fields (e.g. product ids) and keeps valid ones", () => {
  const text = '{"name":"x","category":"custom","criteria":{"match":"all","conditions":[{"field":"boughtProduct","op":"eq","productId":42},{"field":"totalSpent","op":"gte","value":500}]}}';
  const g = parseGeneratedSegment(text);
  assert.equal(g.criteria.conditions.length, 1);
  assert.equal(g.criteria.conditions[0].field, "totalSpent");
});

test("invalid category falls back to custom", () => {
  const text = '{"name":"y","category":"nonsense","criteria":{"match":"all","conditions":[{"field":"ordersCount","op":"gt","value":1}]}}';
  assert.equal(parseGeneratedSegment(text).category, "custom");
});

test("hasTag without a tag is dropped", () => {
  const text = '{"name":"z","category":"custom","criteria":{"match":"all","conditions":[{"field":"hasTag","op":"eq"},{"field":"hasTag","op":"eq","tag":"Filler buyer"}]}}';
  const g = parseGeneratedSegment(text);
  assert.equal(g.criteria.conditions.length, 1);
  assert.equal(g.criteria.conditions[0].tag, "Filler buyer");
});

test("throws when no valid conditions survive", () => {
  const text = '{"name":"empty","category":"custom","criteria":{"match":"all","conditions":[{"field":"boughtProduct","op":"eq","productId":1}]}}';
  assert.throws(() => parseGeneratedSegment(text), /valid rules/);
});

test("throws on non-JSON", () => {
  assert.throws(() => parseGeneratedSegment("sorry, I can't help with that"), /usable segment/);
});
