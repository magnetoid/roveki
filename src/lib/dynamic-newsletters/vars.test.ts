import { test } from "node:test";
import assert from "node:assert/strict";
import { bookVars } from "./vars";
import { renderTemplate } from "@/lib/messaging/templates";
import type { BookCandidate } from "./slots";

/** The {book_N_*} values a send fills in. renderTemplate inserts values as
 * they are, so these must already be HTML-safe — escaped once, here. */

const b = (id: number, name: string): BookCandidate => ({
  id,
  name,
  price: null,
  regularPrice: null,
  sku: null,
  imageUrl: null,
  permalink: null,
  skus: [],
});

test("names are escaped exactly once through renderTemplate", () => {
  const v = bookVars(
    [{ ...b(1, 'Tom & Jerry <"Deluxe">'), price: "12.5", imageUrl: "https://c/x.jpg?a=1&b=2", permalink: "https://s/p/tj" }],
    "GBP",
  );
  assert.equal(v.book_1_name, "Tom &amp; Jerry &lt;&quot;Deluxe&quot;&gt;");
  const html = renderTemplate('<p>{book_1_name}</p><img src="{book_1_image}">', v);
  assert.ok(html.includes("Tom &amp; Jerry"));
  assert.ok(!html.includes("&amp;amp;"));
  assert.ok(html.includes("x.jpg?a=1&amp;b=2"));
  assert.ok(v.book_1_price.includes("12.50"));
});

test("missing slots are empty strings, never left as tokens", () => {
  const v = bookVars([b(1, "A"), b(2, "B")], "GBP");
  assert.equal(Object.keys(v).length, 12);
  assert.equal(v.book_3_name, "");
  assert.equal(renderTemplate("[{book_3_name}]", v), "[]");
});
