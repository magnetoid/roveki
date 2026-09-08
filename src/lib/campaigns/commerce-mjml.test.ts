import { test } from "node:test";
import assert from "node:assert/strict";
import { productMjml, productGridMjml, discountMjml, type CampaignProduct } from "./commerce-mjml";

/** Commerce blocks serialize as plain, escaped MJML — product names are store
 * data rendered into markup, so escaping is load-bearing here. */

const opts = { brandColor: "#0ea5e9", currency: "GBP" };

const product: CampaignProduct = {
  id: 7,
  name: "Prodermis Serum",
  price: "24.5000",
  regularPrice: null,
  sku: "PS-30",
  imageUrl: "https://shop.example.com/wp/serum.jpg",
  permalink: "https://shop.example.com/product/serum",
};

test("product card carries image, name, formatted price and branded button", () => {
  const mjml = productMjml(product, opts);
  assert.match(mjml, /mj-image src="https:\/\/shop\.example\.com\/wp\/serum\.jpg"/);
  assert.match(mjml, /Prodermis Serum/);
  assert.match(mjml, /£24\.50/);
  assert.match(mjml, /mj-button background-color="#0ea5e9"[^>]*href="https:\/\/shop\.example\.com\/product\/serum"/);
});

test("XSS: product name and sku-ish fields are escaped into the markup", () => {
  const evil = { ...product, name: `<script>alert(1)</script> "quoted"` };
  const mjml = productMjml(evil, opts);
  assert.doesNotMatch(mjml, /<script>/);
  assert.match(mjml, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &quot;quoted&quot;/);
});

test("sale price renders strikethrough regular + accent sale; no sale = plain", () => {
  const onSale = { ...product, regularPrice: "30.0000" };
  const mjml = productMjml(onSale, opts);
  assert.match(mjml, /line-through[^<]*£30\.00/);
  assert.match(mjml, /color:#0ea5e9;font-weight:700;">£24\.50/);
  assert.doesNotMatch(productMjml(product, opts), /line-through/);
});

test("no permalink → no button; no image → no mj-image", () => {
  const bare = { ...product, permalink: null, imageUrl: null };
  const mjml = productMjml(bare, opts);
  assert.doesNotMatch(mjml, /mj-button/);
  assert.doesNotMatch(mjml, /mj-image/);
});

test("grid renders one column per product, capped at 3", () => {
  const ps = [product, { ...product, id: 8, name: "B" }, { ...product, id: 9, name: "C" }, { ...product, id: 10, name: "D" }];
  const mjml = productGridMjml(ps, opts);
  assert.equal((mjml.match(/<mj-column>/g) ?? []).length, 3);
  assert.doesNotMatch(mjml, /">D</);
});

test("discount block has the editable placeholder code in brand color", () => {
  const mjml = discountMjml({ brandColor: "#16a34a" });
  assert.match(mjml, /YOURCODE20/);
  assert.match(mjml, /border="2px dashed #16a34a"/);
  assert.match(mjml, /color="#16a34a"/);
});
