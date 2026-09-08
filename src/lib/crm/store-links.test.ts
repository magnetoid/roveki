import { test } from "node:test";
import assert from "node:assert/strict";
import { productUrl, reorderUrl } from "./store-links";

test("productUrl prefers slug, falls back to id, null when neither", () => {
  assert.equal(productUrl("https://shop.test", { slug: "prodermis-cream", id: 42 }), "https://shop.test/product/prodermis-cream");
  assert.equal(productUrl("https://shop.test", { slug: null, id: 42 }), "https://shop.test/?p=42");
  assert.equal(productUrl("https://shop.test", { slug: null, id: null }), null);
});

test("URL builders are null-safe when base is missing", () => {
  assert.equal(productUrl(null, { slug: "x", id: 1 }), null);
  assert.equal(reorderUrl(null, { slug: "x", id: 1 }), null);
});

test("reorderUrl adds the product to the cart", () => {
  assert.equal(reorderUrl("https://shop.test", { slug: "x", id: 42 }), "https://shop.test/?add-to-cart=42");
  // No id → fall back to the product page.
  assert.equal(reorderUrl("https://shop.test", { slug: "prodermis-cream", id: null }), "https://shop.test/product/prodermis-cream");
});

test("a trailing slash on the base is tolerated", () => {
  assert.equal(productUrl("https://shop.test/", { slug: "x", id: 1 }), "https://shop.test/product/x");
});

test("slugs are URL-encoded so spaces and reserved characters can't break the link", () => {
  assert.equal(productUrl("https://shop.test", { slug: "café & co" }), "https://shop.test/product/caf%C3%A9%20%26%20co");
  assert.equal(reorderUrl("https://shop.test", { slug: "vitamin c serum", id: null }), "https://shop.test/product/vitamin%20c%20serum");
});
