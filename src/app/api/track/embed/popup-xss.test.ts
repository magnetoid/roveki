// → src/app/api/track/embed/popup-xss.test.ts (audit #5)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * REGRESSION (#5): the on-site popup snippet built its markup by concatenating
 * staff-authored fields (title/body/ctaText/ctaUrl) straight into innerHTML and
 * rendered it on customers' PUBLIC storefronts — a stored XSS on a third-party
 * site (an <img onerror> in the body executes; ctaUrl could be javascript:).
 * The served embed must build with textContent and validate the CTA scheme.
 * A source check is the right pin: the snippet is ES5 shipped to browsers.
 */

const SRC = readFileSync("src/app/api/track/embed/route.ts", "utf8");

test("popup user fields are rendered via textContent, never innerHTML", () => {
  assert.match(SRC, /\.textContent = p\.title/, "title via textContent");
  assert.match(SRC, /\.textContent = p\.body/, "body via textContent");
  assert.match(SRC, /\.textContent = p\.ctaText/, "ctaText via textContent");
  // No staff-authored field may be concatenated into an innerHTML assignment.
  assert.doesNotMatch(
    SRC,
    /innerHTML\s*=[^;]*p\.(title|body|ctaText|ctaUrl)/,
    "no popup field is concatenated into innerHTML",
  );
});

test("the CTA href is scheme-validated (javascript: rejected)", () => {
  assert.match(SRC, /safeUrl\s*\(/, "a safeUrl guard exists");
  assert.match(SRC, /https\?:\|mailto:\|tel:/, "allowlist of safe schemes");
  assert.match(SRC, /href['"]\s*,\s*safeUrl\(p\.ctaUrl\)/, "href is set through safeUrl");
});
