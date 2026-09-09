import { test } from "node:test";
import assert from "node:assert/strict";
import { starterMjml, themedStarters } from "./email-theme";
import { CAMPAIGN_STARTERS } from "./starters";

/** Brand seeding: the accent and (hosted) logo flow into new-email seeds; bad
 * or missing brand values fall back to the stock look, never broken CSS. */

test("brand color lands on the starter's mj-button", () => {
  const mjml = starterMjml({ color: "#ff6600", logo: null, name: null });
  assert.match(mjml, /mj-button background-color="#ff6600"/);
});

test("no or invalid brand color falls back to the stock accent", () => {
  for (const color of [null, "red", "url(javascript:alert(1))", "#zzz"]) {
    const mjml = starterMjml({ color, logo: null, name: null });
    assert.match(mjml, /mj-button background-color="#2563eb"/);
  }
});

test("logo header only for http(s) URLs (Gmail strips data: URIs)", () => {
  const hosted = starterMjml({ color: null, logo: "https://cdn.example.com/logo.png", name: "Roveki CRM" });
  assert.match(hosted, /<mj-image src="https:\/\/cdn\.example\.com\/logo\.png" alt="Roveki CRM"/);
  const dataUri = starterMjml({ color: null, logo: "data:image/png;base64,AAAA", name: null });
  assert.doesNotMatch(dataUri, /mj-image/);
  const none = starterMjml({ color: null, logo: null, name: null });
  assert.doesNotMatch(none, /mj-image/);
});

test("logo alt text escapes quotes", () => {
  const mjml = starterMjml({ color: null, logo: "https://x.com/l.png", name: 'A "B" C' });
  assert.match(mjml, /alt="A &quot;B&quot; C"/);
});

test("themedStarters recolors every CTA button", () => {
  const themed = themedStarters({ color: "#0a5", logo: null, name: null });
  assert.equal(themed.length, CAMPAIGN_STARTERS.length);
  for (const s of themed) assert.match(s.body, /background:#0a5;/);
});

test("themedStarters falls back to the stock gallery on null/invalid brand", () => {
  assert.equal(themedStarters({ color: null, logo: null, name: null }), CAMPAIGN_STARTERS);
  assert.equal(themedStarters({ color: "not-a-color", logo: null, name: null }), CAMPAIGN_STARTERS);
});
