import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import type { PlaceResult } from "./types";

/**
 * Saved searches — dedup by normalized query key: running the same search
 * (any casing / spacing) updates its existing thread rather than creating a
 * duplicate; a genuinely different query gets its own thread.
 *
 * NOTE: these three tests are intentionally CUMULATIVE — the final case asserts
 * `list.length === 3` over the rows the earlier cases left behind. So the DB is
 * reset ONCE in before() (to a clean, default-org/project-seeded state) rather
 * than per-test; a beforeEach() truncate would erase the accumulated threads and
 * break that assertion.
 */
let searches: typeof import("./searches");

before(async () => {
  await installTestDb();
  await resetTestDb();
  searches = await import("./searches");
});

after(teardownTestDb);

const place = (id: string): PlaceResult => ({
  placeId: id, name: id, address: null, phone: null, website: null,
  category: null, rating: null, ratingCount: null, businessStatus: null, mapsUrl: null,
});

test("upsert dedupes by normalized query — same query (diff casing/spacing) updates one thread", async () => {
  await searches.upsertSearch({ query: "Roveki Clinics London", minRating: null, results: [place("a")], nextPageToken: null }, 1);
  await searches.upsertSearch({ query: "  roveki   clinics   LONDON ", minRating: 4, results: [place("a"), place("b")], nextPageToken: "tok" }, 2);
  const list = await searches.listSearches();
  assert.equal(list.length, 1, "same normalized query → one row");
  assert.equal(list[0].resultCount, 2, "results replaced with the newer run");
  assert.equal(list[0].nextPageToken, "tok");
});

test("results are deduped by placeId inside a single upsert", async () => {
  const s = await searches.upsertSearch(
    { query: "Vets Leeds", minRating: null, results: [place("x"), place("x"), place("y")], nextPageToken: null },
    1,
  );
  assert.equal(s.resultCount, 2, "duplicate placeIds collapsed");
});

test("a genuinely different query creates a separate thread", async () => {
  await searches.upsertSearch({ query: "Aesthetics Manchester", minRating: null, results: [place("c")], nextPageToken: null }, 1);
  const list = await searches.listSearches();
  assert.equal(list.length, 3); // roveki london + vets leeds + aesthetics manchester
});
