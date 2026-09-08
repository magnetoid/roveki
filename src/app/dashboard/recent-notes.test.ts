// → src/app/dashboard/recent-notes.test.ts (feedback #21)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { htmlToText } from "@/lib/html";

/**
 * REGRESSION (#21): team notes are stored as rich HTML (rendered with <RichText>
 * on the contact + notes-board views). The "Recent team notes" widget on the My
 * Day dashboard printed `{n.body}` directly, so React escaped the markup and the
 * reporter saw raw <p>/<strong>… tags. The preview must flatten the HTML to text.
 */

test("htmlToText flattens a rich-HTML note body to clean text (no tags leak)", () => {
  const body = "<p>Called the clinic — <strong>needs a follow-up</strong>.</p><ul><li>send quote</li></ul>";
  const out = htmlToText(body);
  assert.doesNotMatch(out, /<[^>]+>/, "no HTML tags remain");
  assert.match(out, /Called the clinic/);
  assert.match(out, /needs a follow-up/);
  assert.match(out, /send quote/);
});

test("plain-text note bodies pass through htmlToText unchanged", () => {
  assert.equal(htmlToText("Just a plain note"), "Just a plain note");
});

test("the dashboard 'recent notes' preview flattens the body via htmlToText, not raw {n.body}", () => {
  const page = readFileSync(join(process.cwd(), "src/app/dashboard/page.tsx"), "utf8");
  assert.match(page, /htmlToText\(n\.body\)/, "note body is passed through htmlToText");
  assert.doesNotMatch(page, />\{n\.body\}</, "raw {n.body} render would leak HTML tags");
});
