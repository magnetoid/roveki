import { test } from "node:test";
import assert from "node:assert/strict";
import { toNumber, formatNumber, formatPercent, formatDays, formatCurrency, setMoneyDecimals } from "./format";

test("toNumber parses numbers and numeric strings, rejects junk", () => {
  assert.equal(toNumber(42), 42);
  assert.equal(toNumber("42.5"), 42.5);
  assert.equal(toNumber(null), null);
  assert.equal(toNumber(undefined), null);
  assert.equal(toNumber("abc"), null);
  assert.equal(toNumber(Infinity), null);
});

test("formatNumber returns an em dash for nullish/invalid input", () => {
  assert.equal(formatNumber(null), "—");
  assert.equal(formatNumber(undefined), "—");
  assert.equal(formatNumber("abc"), "—");
  assert.equal(formatNumber(5), "5"); // locale-safe single digit
  assert.equal(formatNumber(1234567), "1,234,567"); // pinned en-GB grouping
});

test("formatDays rounds and suffixes 'd'; nullish → em dash", () => {
  assert.equal(formatDays(12.4), "12d");
  assert.equal(formatDays(12.6), "13d");
  assert.equal(formatDays(0), "0d");
  assert.equal(formatDays(null), "—");
});

test("formatPercent renders a percentage and guards nullish/non-finite", () => {
  assert.equal(formatPercent(null), "—");
  assert.equal(formatPercent(Infinity), "—");
  const p = formatPercent(0.5);
  assert.match(p, /50/);
  assert.match(p, /%/);
});

test("formatCurrency guards nullish/invalid input with an em dash", () => {
  assert.equal(formatCurrency(null), "—");
  assert.equal(formatCurrency(undefined), "—");
  assert.equal(formatCurrency("abc"), "—");
  assert.match(formatCurrency(1234.5, "GBP"), /1.?234/);
});

test("formatCurrency is pinned to en-GB and defaults to GBP", () => {
  assert.equal(formatCurrency(1234.5), "£1,234.50"); // GBP default
  assert.equal(formatCurrency(1234.5, "GBP"), "£1,234.50");
  assert.equal(formatCurrency(1234.5, "GBP", 0), "£1,235"); // whole-pound display
  assert.equal(formatCurrency(1234.5, "EUR"), "€1,234.50"); // explicit currency wins
});

test("formatCurrency honours the app-wide money-decimals setting", () => {
  try {
    setMoneyDecimals(false); // whole numbers, app-wide
    assert.equal(formatCurrency(1234.56), "£1,235");
    assert.equal(formatCurrency(1000), "£1,000");
    assert.equal(formatCurrency(1234.56, "GBP", 2), "£1,234.56"); // explicit digits still win
    setMoneyDecimals(true); // pennies (the default)
    assert.equal(formatCurrency(1234.56), "£1,234.56");
    assert.equal(formatCurrency(1234.5, "GBP", 0), "£1,235"); // explicit 0 still wins
  } finally {
    setMoneyDecimals(true); // restore default so other tests are unaffected
  }
});
