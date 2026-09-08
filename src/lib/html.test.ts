import { test } from "node:test";
import assert from "node:assert/strict";
import { looksLikeHtml, htmlToText, textToHtml, splitQuotedEmail } from "./html";

test("splitQuotedEmail separates new content from quoted reply history", () => {
  const gmail = "<p>Sounds good.</p><blockquote class=\"gmail_quote\"><p>On Fri, John wrote:</p><p>orig</p></blockquote>";
  const g = splitQuotedEmail(gmail);
  assert.equal(g.main, "<p>Sounds good.</p>");
  assert.ok(g.quoted && g.quoted.includes("blockquote"));

  const plain = "Yes please.\n\nOn Fri, someone wrote:\n> the original";
  const p = splitQuotedEmail(plain);
  assert.equal(p.main, "Yes please.");
  assert.ok(p.quoted && p.quoted.includes(">"));

  assert.equal(splitQuotedEmail("<p>No quote here.</p>").quoted, null);
  assert.equal(splitQuotedEmail("").quoted, null);
});

test("looksLikeHtml detects markup, not plain text", () => {
  assert.equal(looksLikeHtml("<p>hi</p>"), true);
  assert.equal(looksLikeHtml("plain text {name}"), false);
  assert.equal(looksLikeHtml(""), false);
  assert.equal(looksLikeHtml(null), false);
});

test("htmlToText strips tags, keeps line breaks and bullets, decodes entities", () => {
  const html = "<p>Hi <strong>Dr</strong></p><ul><li>One</li><li>Two</li></ul>";
  const text = htmlToText(html);
  assert.match(text, /Hi Dr/);
  assert.match(text, /• One/);
  assert.match(text, /• Two/);
  assert.ok(!text.includes("<"), "no tags remain");
  assert.equal(htmlToText("<p>Tom &amp; Jerry &lt;3</p>"), "Tom & Jerry <3");
});

test("htmlToText passes plain text through unchanged", () => {
  assert.equal(htmlToText("just plain"), "just plain");
  assert.equal(htmlToText(""), "");
});

test("textToHtml wraps paragraphs/line-breaks and escapes, but leaves HTML alone", () => {
  assert.equal(textToHtml("line1\nline2\n\npara2"), "<p>line1<br>line2</p><p>para2</p>");
  // Plain text (no tag-like sequences) gets its &, <, > escaped.
  assert.equal(textToHtml("3 < 5 & 6 > 2"), "<p>3 &lt; 5 &amp; 6 &gt; 2</p>");
  // Anything that already looks like HTML is passed through untouched.
  assert.equal(textToHtml("<p>already</p>"), "<p>already</p>");
  assert.equal(textToHtml(""), "");
});

test("htmlToText and textToHtml round-trip preserves the visible text", () => {
  const original = "First line\nsecond line";
  assert.equal(htmlToText(textToHtml(original)), original);
});
