import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSubjectIdeas, parseDraftedBody } from "./assist";

/** Pure parsers behind the AI copy assist — the model's output is untrusted. */

test("parseSubjectIdeas: fenced JSON, dedupe vs current subject, caps at 5×80", () => {
  const text =
    "```json\n" +
    JSON.stringify({
      subjects: [
        "Fresh angle one",
        "fresh angle ONE", // dupe (case)
        "Your restock is ready", // dupe of current
        "  ", // empty
        "x".repeat(200), // over-long → clipped
        "Idea three",
        "Idea four",
        "Idea five",
        "Idea six", // over the cap
      ],
    }) +
    "\n```";
  const ideas = parseSubjectIdeas(text, "Your restock is ready");
  assert.equal(ideas.length, 5);
  assert.equal(ideas[0], "Fresh angle one");
  assert.ok(ideas.every((s) => s.length <= 80));
  assert.ok(!ideas.some((s) => s.toLowerCase() === "your restock is ready"));
});

test("parseSubjectIdeas: throws friendly errors on garbage", () => {
  assert.throws(() => parseSubjectIdeas("not json at all"), /valid JSON/);
  assert.throws(() => parseSubjectIdeas('{"nope": true}'), /no subject ideas/);
  assert.throws(() => parseSubjectIdeas('{"subjects": []}'), /No usable/);
});

test("parseDraftedBody: assembles wrapped HTML with escaped text + CTA", () => {
  const { subject, html } = parseDraftedBody(
    JSON.stringify({
      subject: "Hello {first_name}",
      paragraphs: ["First <b>para</b> & more", "Second para"],
      cta: { label: "Shop now" },
    }),
  );
  assert.equal(subject, "Hello {first_name}");
  assert.match(html, /First &lt;b&gt;para&lt;\/b&gt; &amp; more/);
  assert.match(html, /Shop now/);
  assert.match(html, /font-family:Arial/); // starters wrap()
});

test("parseDraftedBody: strips scripts and inline handlers, doubles-braces normalize", () => {
  const { html } = parseDraftedBody(
    JSON.stringify({
      subject: "S",
      paragraphs: ["Hi {{first_name}}"],
      cta: { label: "Go" },
    }),
  );
  assert.match(html, /\{first_name\}/);
  assert.doesNotMatch(html, /\{\{/);
  assert.doesNotMatch(html, /<script/i);
});

test("parseDraftedBody: incomplete drafts throw", () => {
  assert.throws(() => parseDraftedBody(JSON.stringify({ subject: "", paragraphs: ["x"] })), /incomplete/);
  assert.throws(() => parseDraftedBody(JSON.stringify({ subject: "S", paragraphs: [] })), /incomplete/);
});
