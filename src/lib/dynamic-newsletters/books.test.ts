import { test } from "node:test";
import assert from "node:assert/strict";
import {
  booksSectionMjml,
  booksTokenSectionMjml,
  swapBooksSection,
  hasBooksSection,
  usesBookTokens,
  sanitiseBookPicks,
} from "./books";
import type { CampaignProduct } from "@/lib/campaigns/commerce-mjml";

/** The canvas shows the author's first 3 picks; the saved body swaps that
 * section for the same grid built from {book_N_*} tokens. */

const O = { brandColor: "#0f766e", currency: "GBP" };
const p = (id: number, name: string): CampaignProduct => ({
  id,
  name,
  price: "10",
  regularPrice: null,
  sku: null,
  imageUrl: `https://cdn.example/${id}.jpg`,
  permalink: `https://shop.example.com/products/${id}`,
});

test("the section shows the first 3 picks, marked as books", () => {
  const m = booksSectionMjml(
    [1, 2, 3, 4, 5].map((i) => p(i, `Book ${i}`)),
    O,
  );
  assert.equal((m.match(/<mj-column>/g) ?? []).length, 3);
  assert.ok(m.includes('data-roveki-kind="books"') && m.includes("Book 3") && !m.includes("Book 4"));
});

test("the token grid carries every slot's tokens", () => {
  const t = booksTokenSectionMjml(O);
  for (const s of [1, 2, 3]) {
    assert.ok(t.includes(`{book_${s}_name}`), `name ${s}`);
    assert.ok(t.includes(`src="{book_${s}_image}"`), `image ${s}`);
    assert.ok(t.includes(`href="{book_${s}_url}"`), `url ${s}`);
    assert.ok(t.includes(`{book_${s}_price}`), `price ${s}`);
  }
  assert.ok(!booksTokenSectionMjml({ ...O, showPrices: false }).includes("_price}"));
});

test("swap replaces only the books section, wherever its attribute sits", () => {
  const src = `<mj-body><mj-section padding="16px 0" css-class="x" data-roveki-kind="books"><mj-column><mj-text>Old</mj-text></mj-column></mj-section><mj-section data-roveki-kind="products"><mj-column><mj-text>Keep</mj-text></mj-column></mj-section></mj-body>`;
  const out = swapBooksSection(src, "<mj-section>NEW</mj-section>");
  assert.ok(out.includes("NEW") && !out.includes("Old") && out.includes("Keep"));
  assert.equal(swapBooksSection("<mj-body></mj-body>", "X"), "<mj-body></mj-body>");
  assert.ok(hasBooksSection(src) && !hasBooksSection(out));
});

test("usesBookTokens", () => {
  assert.ok(usesBookTokens("<p>{book_2_url}</p>"));
  assert.ok(!usesBookTokens("<p>{first_name}</p>"));
});

test("sanitiseBookPicks keeps positive ints, de-duplicates in order, caps at 12", () => {
  assert.deepEqual(sanitiseBookPicks({ productIds: [3, 3, 0, -2, "7", 1.5, 9], showPrices: false }), {
    productIds: [3, 9],
    showPrices: false,
  });
  assert.equal(sanitiseBookPicks({ productIds: [] }), null);
  assert.equal(sanitiseBookPicks(null), null);
  assert.equal(sanitiseBookPicks({ productIds: Array.from({ length: 20 }, (_, i) => i + 1) })!.productIds.length, 12);
  assert.equal(sanitiseBookPicks({ productIds: [1] })!.showPrices, true);
});
