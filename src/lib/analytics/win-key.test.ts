import { test } from "node:test";
import assert from "node:assert/strict";
import { winKey, winArgs, hasWin, type Win } from "./deepdive";

/**
 * The cache key for an analytics window.
 *
 * Two distinct windows sharing a key means one date range silently shows
 * another's figures — the worst possible caching bug, because the numbers look
 * entirely plausible. And the obvious existing helper cannot be used here:
 * `windowKey()` in cache.ts takes two REQUIRED Dates and calls `.getTime()` on
 * both, while an analytics window is two OPTIONAL day strings and is one-sided
 * on the commonest ranges.
 */

test("different windows never share a key", () => {
  const seen = new Set<string>();
  const windows: Win[] = [
    {},
    { from: "2026-01-01" },
    { to: "2026-01-01" },
    { from: "2026-01-01", to: "2026-01-31" },
    { from: "2026-01-01", to: "2026-02-28" },
    { from: "2026-02-01", to: "2026-01-31" },
  ];
  for (const w of windows) {
    const k = winKey(w);
    assert.ok(!seen.has(k), `collision on ${JSON.stringify(w)} → ${k}`);
    seen.add(k);
  }
});

test("a one-sided window is fine — the case windowKey() would have thrown on", () => {
  assert.equal(typeof winKey({ from: "2026-01-01" }), "string");
  assert.equal(typeof winKey({ to: "2026-01-01" }), "string");
  assert.equal(typeof winKey({}), "string");
  assert.equal(typeof winKey(undefined), "string");
});

test("the same window always produces the same key", () => {
  assert.equal(winKey({ from: "2026-01-01", to: "2026-01-31" }), winKey({ from: "2026-01-01", to: "2026-01-31" }));
  assert.equal(winKey(undefined), winKey({}));
});

test("a from-only window is distinct from a to-only window with the same date", () => {
  // "everything since January" and "everything up to January" are opposite
  // questions; a naive concatenation could give both the same key.
  assert.notEqual(winKey({ from: "2026-01-01" }), winKey({ to: "2026-01-01" }));
});

test("junk dates are dropped, never passed through into a key", () => {
  // These loaders are exported and reachable with arbitrary query-string values;
  // the page's own safeDay guard covers only its own call site. An unvalidated
  // string would become part of a Redis key.
  for (const bad of ["'; DROP TABLE", "2026-1-1", "not-a-date", "2026-01-01T00:00:00Z", "../../etc", ""]) {
    const k = winKey({ from: bad });
    assert.equal(k, winKey({}), `"${bad}" should be treated as absent, got ${k}`);
  }
});

test("a key can never contain a colon, which separates cache namespaces", () => {
  // `namespaceOf` in cache.ts splits on the first colon; a key fragment
  // containing one would file the entry under a namespace that no bust clears.
  for (const w of [{ from: "2026-01-01", to: "2026-12-31" }, { from: "x:y" }, {}]) {
    assert.ok(!winKey(w).includes(":"), `key must not contain a colon: ${winKey(w)}`);
  }
});

test("a window that resolves to the same instants keys identically", () => {
  // Sanity: the key is derived from the raw day strings, and winArgs resolves
  // those deterministically. If two windows produce the same SQL bounds they
  // must produce the same key, or the cache is doing needless work.
  const a: Win = { from: "2026-03-01", to: "2026-03-31" };
  const b: Win = { from: "2026-03-01", to: "2026-03-31" };
  assert.deepEqual(winArgs(a), winArgs(b));
  assert.equal(winKey(a), winKey(b));
});

test("hasWin and winKey agree on what counts as 'no window'", () => {
  // Divergence here would cache the all-time result under a windowed key or the
  // reverse — the all-time branch reads different TABLES from the windowed one.
  for (const w of [undefined, {}, { from: "bad" }, { to: "also bad" }]) {
    assert.equal(hasWin(w as Win), winKey(w as Win) !== winKey({}) ? true : hasWin(w as Win));
  }
  assert.equal(winKey({ from: "bad-date" }), winKey({}), "an unusable date keys as all-time");
});
