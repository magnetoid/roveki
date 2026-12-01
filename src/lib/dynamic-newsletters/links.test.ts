import { test } from "node:test";
import assert from "node:assert/strict";
import { buildShopLink, validateShopLinkPattern } from "./links";

/** Medusa gives a product a handle, not a page address, so a book's link is
 * built from the shop link pattern set on the plugin's config page. */

const P = "https://shop.example.com/products/{handle}";

test("builds a link from the pattern", () => {
  assert.equal(buildShopLink(P, "hitlers-war"), "https://shop.example.com/products/hitlers-war");
});

test("encodes the handle", () => {
  assert.equal(buildShopLink(P, "a b/c"), "https://shop.example.com/products/a%20b%2Fc");
});

test("no pattern or no handle gives no link", () => {
  assert.equal(buildShopLink("", "x"), null);
  assert.equal(buildShopLink(P, null), null);
  assert.equal(buildShopLink(P, ""), null);
});

test("pattern validation", () => {
  assert.equal(validateShopLinkPattern(""), null); // empty clears the setting
  assert.match(validateShopLinkPattern("shop.example.com/{handle}") ?? "", /http/);
  assert.match(validateShopLinkPattern("https://shop.example.com/products") ?? "", /\{handle\}/);
  assert.equal(validateShopLinkPattern(P), null);
});
