import { test } from "node:test";
import assert from "node:assert/strict";
import { isOwned, fillBookSlots, NOTHING_OWNED, type BookCandidate, type OwnedBooks } from "./slots";

/** Which 3 books a reader gets: unowned picks, then unowned best-sellers, then
 * owned picks, then owned best-sellers — never the same book twice. */

const b = (id: number, name: string, skus: string[] = []): BookCandidate => ({
  id,
  name,
  price: "10",
  regularPrice: null,
  sku: skus[0] ?? null,
  imageUrl: null,
  permalink: null,
  skus,
});

const owned = (o: Partial<{ ids: number[]; skus: string[]; titles: string[] }>): OwnedBooks => ({
  productIds: new Set(o.ids ?? []),
  skus: new Set(o.skus ?? []),
  titles: new Set(o.titles ?? []),
});

test("owned by id, by SKU (case-insensitive), or by normalised title", () => {
  assert.ok(isOwned(b(1, "A"), owned({ ids: [1] })));
  assert.ok(isOwned(b(2, "B", ["BK-2"]), owned({ skus: ["bk-2"] })));
  assert.ok(isOwned(b(3, "Hitler's War - Paperback"), owned({ titles: ["hitlers war"] })));
  assert.ok(!isOwned(b(4, ""), owned({ titles: [""] })));
});

test("fill order: unowned picks, unowned best-sellers, owned picks", () => {
  const r = fillBookSlots([b(1, "A"), b(2, "B")], [b(9, "Z"), b(8, "Y")], owned({ ids: [1] }));
  assert.deepEqual(
    r.map((s) => [s.book.id, s.reason]),
    [
      [2, "pick"],
      [9, "best-seller"],
      [8, "best-seller"],
    ],
  );
});

test("owned picks fill only when nothing unowned is left", () => {
  const r = fillBookSlots([b(1, "A"), b(2, "B"), b(3, "C")], [b(1, "A")], owned({ ids: [1, 2] }));
  assert.deepEqual(
    r.map((s) => [s.book.id, s.reason]),
    [
      [3, "pick"],
      [1, "owned-pick"],
      [2, "owned-pick"],
    ],
  );
});

test("never the same product or the same title twice", () => {
  const r = fillBookSlots(
    [b(1, "Dune (Hardback)")],
    [b(1, "Dune (Hardback)"), b(2, "Dune - Paperback"), b(3, "Emma")],
    NOTHING_OWNED,
  );
  assert.deepEqual(
    r.map((s) => s.book.id),
    [1, 3],
  );
});

test("a tiny catalogue gives fewer slots, not repeats", () => {
  assert.equal(fillBookSlots([b(1, "A")], [], NOTHING_OWNED).length, 1);
});
