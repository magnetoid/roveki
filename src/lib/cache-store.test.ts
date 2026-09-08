import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryCache, SingleFlight } from "./cache-store";

/**
 * The two mechanical parts of the cache.
 *
 * Both matter more than usual right now: with no Redis configured, this memory
 * map IS the cache, and every miss on this instance is an expensive query run
 * again.
 */

test("a value round-trips, and expires on its TTL", () => {
  const c = new MemoryCache();
  const t0 = 1_000_000;
  c.set("k", "v", 60, t0);
  assert.equal(c.get("k", t0 + 59_000), "v");
  assert.equal(c.get("k", t0 + 61_000), null, "past its TTL it is gone");
});

test("eviction drops the least recently USED, not the first inserted", () => {
  // The bug this pins: a Map iterates in INSERTION order, so evicting
  // keys().next() drops the oldest-inserted entry — which in a cache is usually
  // the hottest one, inserted first precisely because it is asked for first.
  const c = new MemoryCache(3);
  const t = 1_000;
  c.set("a", "1", 60, t);
  c.set("b", "2", 60, t);
  c.set("c", "3", 60, t);

  c.get("a", t); // "a" is now the most recently used
  c.set("d", "4", 60, t); // over capacity → evict

  assert.equal(c.get("a", t), "1", "the recently-read key survives");
  assert.equal(c.get("b", t), null, "the genuinely least-recently-used one went");
  assert.equal(c.get("d", t), "4");
});

test("expired entries are pruned before anything live is evicted", () => {
  const c = new MemoryCache(2);
  const t = 1_000;
  c.set("stale", "x", 1, t);
  c.set("fresh", "y", 600, t);
  c.set("new", "z", 600, t + 5_000); // 'stale' has expired by now

  assert.equal(c.get("fresh", t + 5_000), "y", "a live entry is not evicted while dead ones remain");
  assert.equal(c.get("stale", t + 5_000), null);
  assert.equal(c.get("new", t + 5_000), "z");
});

test("refreshing a key also counts as recent use", () => {
  const c = new MemoryCache(2);
  const t = 1_000;
  c.set("a", "1", 60, t);
  c.set("b", "2", 60, t);
  c.set("a", "1b", 60, t); // refresh → 'a' becomes most recent
  c.set("c", "3", 60, t); // evicts the LRU, which must be 'b'

  assert.equal(c.get("a", t), "1b");
  assert.equal(c.get("b", t), null);
});

test("deleteByPrefix clears a namespace and leaves the rest", () => {
  const c = new MemoryCache();
  const t = 1_000;
  c.set("cache:pulse:a", "1", 60, t);
  c.set("cache:pulse:b", "2", 60, t);
  c.set("cache:company:x", "3", 60, t);

  assert.equal(c.deleteByPrefix(["cache:pulse"]), 2);
  assert.equal(c.get("cache:company:x", t), "3", "another namespace is untouched");
  assert.equal(c.get("cache:pulse:a", t), null);
});

test("entries() reports only live rows", () => {
  const c = new MemoryCache();
  const t = 1_000;
  c.set("live", "abc", 600, t);
  c.set("dead", "xyz", 1, t);
  const rows = c.entries(t + 5_000);
  assert.deepEqual(
    rows.map((r) => r.key),
    ["live"],
  );
  assert.equal(rows[0].bytes, 3);
});

test("concurrent callers for one key run the loader ONCE", async () => {
  // The stampede this prevents: the dashboard fires nine analytics queries at
  // once, all miss together, and all nine run the same expensive SQL.
  const f = new SingleFlight();
  let runs = 0;
  let release!: (v: string) => void;
  const gate = new Promise<string>((r) => (release = r));
  const loader = () => {
    runs++;
    return gate;
  };

  const all = Promise.all([f.run("k", loader), f.run("k", loader), f.run("k", loader)]);
  assert.equal(f.pending, 1, "one load in flight, not three");
  release("value");
  const results = await all;

  assert.equal(runs, 1, "the expensive work happened once");
  assert.deepEqual(results.map((r) => r.value), ["value", "value", "value"]);
  assert.deepEqual(
    results.map((r) => r.joined),
    [false, true, true],
    "only the first caller owns the load; the others joined it",
  );
});

test("different keys do not share a load", async () => {
  const f = new SingleFlight();
  let runs = 0;
  const loader = async () => {
    runs++;
    return "v";
  };
  await Promise.all([f.run("a", loader), f.run("b", loader)]);
  assert.equal(runs, 2);
});

test("a failed load is not remembered", async () => {
  // The trap: caching the rejected promise would make one transient failure the
  // permanent answer for every later caller.
  const f = new SingleFlight();
  await assert.rejects(f.run("k", async () => { throw new Error("boom"); }));
  assert.equal(f.pending, 0, "cleared even on rejection");

  const { value } = await f.run("k", async () => "recovered");
  assert.equal(value, "recovered");
});
