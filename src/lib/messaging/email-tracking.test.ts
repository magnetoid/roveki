import { test, before } from "node:test";
import assert from "node:assert/strict";

/**
 * Pure tests for the email-tracking helpers: HMAC token roundtrips (and the
 * ways they must FAIL — tamper, wrong purpose, garbage), click signatures
 * binding the destination URL (no open redirect), and the HTML decoration
 * against fixtures shaped like our two real generators (GrapesJS juice-inlined
 * newsletters, TipTap rich text).
 */

let tracking: typeof import("./email-tracking");

before(async () => {
  process.env.AUTH_SECRET = "test-secret-for-email-tracking";
  tracking = await import("./email-tracking");
});

test("token roundtrip per purpose; tamper/garbage/wrong-purpose all rejected", () => {
  const t = tracking.signToken("o", 42);
  assert.deepEqual(tracking.verifyToken("o", t), { id: 42, kind: "s" });
  // wrong purpose — an open token must not act as an unsubscribe
  assert.equal(tracking.verifyToken("u", t), null);
  // tampered id
  assert.equal(tracking.verifyToken("o", t.replace(/^42/, "43")), null);
  // tampered sig
  assert.equal(tracking.verifyToken("o", `42.${"A".repeat(22)}`), null);
  // garbage shapes never throw
  assert.equal(tracking.verifyToken("o", ""), null);
  assert.equal(tracking.verifyToken("o", "not-a-token"), null);
  assert.equal(tracking.verifyToken("o", "-1.abc"), null);
});

test("click signature binds the destination URL", () => {
  const token = tracking.signToken("c", 7);
  const url = "https://example.com/product?a=1&b=2";
  const sig = tracking.signClickUrl(7, url);
  assert.deepEqual(tracking.verifyClick(token, url, sig), { id: 7, kind: "s" });
  // Repointing the redirect fails — not an open redirect.
  assert.equal(tracking.verifyClick(token, "https://evil.example/phish", sig), null);
  assert.equal(tracking.verifyClick(token, url, tracking.signClickUrl(8, url)), null);
});

test("automation (kind 'a') tokens are namespaced and can't cross into campaign space", () => {
  const a = tracking.signToken("o", 42, "a");
  assert.ok(a.startsWith("a"), "automation token is prefixed");
  assert.deepEqual(tracking.verifyToken("o", a), { id: 42, kind: "a" });
  // Same numeric id, campaign kind — a different signature (kind is in the subject).
  const s = tracking.signToken("o", 42);
  assert.notEqual(a, `a${s}`);
  assert.deepEqual(tracking.verifyToken("o", s), { id: 42, kind: "s" });
  // Click sig binds kind: an automation token needs an automation-space sig.
  const url = "https://x.example/p";
  const at = tracking.signToken("c", 5, "a");
  assert.deepEqual(tracking.verifyClick(at, url, tracking.signClickUrl(5, url, "a")), { id: 5, kind: "a" });
  assert.equal(tracking.verifyClick(at, url, tracking.signClickUrl(5, url)), null);
});

test("decorate with kind 'a' emits automation-namespaced tracking tokens", () => {
  const out = tracking.decorateEmailHtml(`<body><a href="https://x.example/p">x</a></body>`, {
    sendId: 3,
    base: "https://crm.example.com",
    kind: "a",
  });
  assert.ok(/\/api\/public\/e\/o\/a\d+\./.test(out), "open pixel token prefixed 'a'");
  assert.ok(/\/api\/public\/e\/c\/a\d+\./.test(out), "click token prefixed 'a'");
  assert.ok(/\/unsubscribe\/a\d+\./.test(out), "unsub token prefixed 'a'");
});

const OPTS = { sendId: 9, base: "https://crm.example.com" };

test("rewrites http(s) hrefs through the click redirect (both quote styles, entities decoded)", () => {
  const html =
    `<html><body><table><tr><td>` +
    `<a href="https://shop.example.com/p?x=1&amp;y=2" style="color:#333">Buy</a>` +
    `<a href='https://shop.example.com/other'>Other</a>` +
    `</td></tr></table></body></html>`;
  const out = tracking.decorateEmailHtml(html, OPTS);

  assert.ok(out.includes("/api/public/e/c/"), "links rewritten through the redirect");
  assert.ok(!out.includes('href="https://shop.example.com/p'), "original double-quoted href replaced");
  assert.ok(!out.includes("href='https://shop.example.com/other'"), "original single-quoted href replaced");
  // The u= param carries the ENTITY-DECODED url (&amp; → &)
  assert.ok(out.includes(encodeURIComponent("https://shop.example.com/p?x=1&y=2")), "entities decoded before signing");
  // Attribute output stays double-quoted and HTML-escaped (& → &amp;)
  assert.ok(/href="[^"]*\/api\/public\/e\/c\/[^"]*&amp;s=/.test(out), "tracking URL attribute-escaped");
});

test("mailto/tel/anchors/own-links are left alone", () => {
  const html =
    `<p><a href="mailto:hi@x.com">mail</a><a href="tel:+441234">call</a>` +
    `<a href="#top">top</a><a href="https://crm.example.com/unsubscribe/1.abc">unsub</a></p>`;
  const out = tracking.decorateEmailHtml(html, OPTS);
  assert.ok(out.includes('href="mailto:hi@x.com"'));
  assert.ok(out.includes('href="tel:+441234"'));
  assert.ok(out.includes('href="#top"'));
  assert.ok(out.includes("/unsubscribe/1.abc"), "existing unsubscribe link untouched");
  // …and because an unsubscribe link exists, no second footer is appended.
  assert.equal(out.match(/\/unsubscribe\//g)!.length, 1);
});

test("pixel lands before </body>; footer appended when absent", () => {
  const html = `<html><body><p>Hello {name}</p></body></html>`;
  const out = tracking.decorateEmailHtml(html, OPTS);
  const pixelAt = out.indexOf("/api/public/e/o/");
  const bodyAt = out.search(/<\/body\s*>/i);
  assert.ok(pixelAt > 0 && pixelAt < bodyAt, "pixel inside the body");
  assert.ok(out.includes("/unsubscribe/"), "footer appended");
  assert.ok(out.includes(">Unsubscribe</a>"));
});

test("fragment HTML (no <body>) still gets pixel + footer appended", () => {
  const out = tracking.decorateEmailHtml(`<p>Hi</p>`, OPTS);
  assert.ok(out.includes("/api/public/e/o/"));
  assert.ok(out.includes("/unsubscribe/"));
});

test("plain text gets an unsubscribe line only — never a pixel, never HTML", () => {
  const out = tracking.decorateEmailText("Hi Sarah,\nreorder today.", OPTS);
  assert.ok(out.startsWith("Hi Sarah,"));
  assert.ok(out.includes("Unsubscribe: https://crm.example.com/unsubscribe/"));
  assert.ok(!out.includes("<img"), "no pixel in text emails");
  // idempotent — an already-decorated body is left alone
  assert.equal(tracking.decorateEmailText(out, OPTS), out);
});

test("unsubHeaders carries both RFC 8058 headers", () => {
  const h = tracking.unsubHeaders("https://crm.example.com", "9.sig");
  assert.equal(h["List-Unsubscribe"], "<https://crm.example.com/api/public/e/u/9.sig>");
  assert.equal(h["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
});

test("decorateAutomationEmail: html gets pixel + click rewrite + List-Unsubscribe headers (kind 'a')", () => {
  const { body, headers } = tracking.decorateAutomationEmail(
    "https://crm.example.com",
    42,
    `<html><body><a href="https://shop.example.com/p/1">Buy</a></body></html>`,
    true,
  );
  assert.match(body, /\/api\/public\/e\/o\//, "open pixel present");
  assert.match(body, /\/api\/public\/e\/c\//, "click redirect present");
  assert.ok(headers, "headers present");
  assert.match(headers["List-Unsubscribe"], /^<https:\/\/crm\.example\.com\/api\/public\/e\/u\//);
  assert.equal(headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  // kind "a" namespacing: the click token parses as an AUTOMATION token, so the
  // public routes attribute it to automation_actions, never campaign_sends.
  const token = body.match(/\/api\/public\/e\/c\/([^?"]+)/)?.[1];
  assert.ok(token);
  const parsed = tracking.verifyToken("c", decodeURIComponent(token));
  assert.equal(parsed?.kind, "a", "token carries the automation namespace");
  assert.equal(parsed?.id, 42);
});

test("decorateAutomationEmail: plain text gets unsubscribe line + headers, no pixel", () => {
  const { body, headers } = tracking.decorateAutomationEmail("https://crm.example.com", 7, "Hi there", false);
  assert.match(body, /Unsubscribe: https:\/\/crm\.example\.com\/unsubscribe\//);
  assert.doesNotMatch(body, /<img/);
  assert.ok(headers?.["List-Unsubscribe"]);
});

test("decorateAutomationEmail: empty base leaves the body untouched, no headers (bare local dev)", () => {
  const { body, headers } = tracking.decorateAutomationEmail("", 7, "<p>raw</p>", true);
  assert.equal(body, "<p>raw</p>");
  assert.equal(headers, undefined);
});
