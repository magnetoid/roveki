import { test } from "node:test";
import assert from "node:assert/strict";
import { inlineCidImages } from "./inline-images";

const png = Buffer.from("hello-png");
const b64 = png.toString("base64");

test("rewrites a quoted cid: img src to a data URI", () => {
  const out = inlineCidImages(
    `<p>hi</p><img src="cid:logo@x" alt="logo">`,
    [{ cid: "logo@x", contentType: "image/png", content: png }],
  );
  assert.ok(out.includes(`src="data:image/png;base64,${b64}"`));
  assert.ok(!out.includes("cid:logo@x"));
});

test("matches cid case-insensitively and strips angle brackets", () => {
  const out = inlineCidImages(
    `<img src='cid:LOGO@X'>`,
    [{ contentId: "<logo@x>", contentType: "image/png", content: png }],
  );
  assert.ok(out.includes(`data:image/png;base64,${b64}`));
});

test("leaves remote and unmatched cid images untouched", () => {
  const html = `<img src="https://x/y.png"><img src="cid:missing">`;
  const out = inlineCidImages(html, [{ cid: "other", contentType: "image/png", content: png }]);
  assert.equal(out, html);
});

test("skips non-image and oversized attachments", () => {
  const big = Buffer.alloc(300 * 1024, 1);
  const html = `<img src="cid:a"><img src="cid:b">`;
  const out = inlineCidImages(html, [
    { cid: "a", contentType: "application/pdf", content: png },
    { cid: "b", contentType: "image/png", content: big },
  ]);
  assert.equal(out, html); // pdf ignored, image too big → both left as cid
});

test("no attachments / no html is a no-op", () => {
  assert.equal(inlineCidImages("<img src='cid:a'>", []), "<img src='cid:a'>");
  assert.equal(inlineCidImages("", [{ cid: "a", contentType: "image/png", content: png }]), "");
});
