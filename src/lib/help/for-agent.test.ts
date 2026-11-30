import { test } from "node:test";
import assert from "node:assert/strict";
import { findGuides, readGuide } from "./for-agent";
import { allArticles } from "./registry";

/**
 * an AI agent answering "how do I…" questions.
 *
 * The failure that matters here is not a bad answer, it is a CONFIDENT bad link.
 * She writes citations, people click them, and a fabricated /help path 404s
 * someone who trusted her. Three things prevent it: the instruction, the fact
 * that every href she can see came out of a tool, and `readGuide` refusing an
 * unknown one with a correction she can act on in the same turn. The third is
 * the only one that is testable, so it is tested hardest.
 */

const ALL_PLUGINS = ["stripe", "superpayments", "webpush", "tracking", "calls", "livechat", "leadfinder", "deals", "commerce", "automation", "campaigns", "landing-pages"];

test("a product question finds the right guide with prose to answer from", () => {
  const hits = findGuides("what does revenue mean", 4, ALL_PLUGINS);
  assert.ok(hits.length > 0, "no guides found");
  assert.equal(hits[0].href, "/help/reference/what-revenue-means");
  assert.ok(hits[0].excerpt.length > 200, "excerpt too short to answer from");
  assert.ok(!hits[0].excerpt.includes("**"), "markup reached the model");
});

test("every href she can see resolves — she is never handed a dead link", () => {
  const live = new Set(allArticles().map((a) => a.href));
  for (const q of ["revenue", "roles", "consent", "campaign", "merge"]) {
    for (const hit of findGuides(q, 8, ALL_PLUGINS)) {
      assert.ok(live.has(hit.href), `search_docs returned a dead href: ${hit.href}`);
    }
  }
});

test("an unknown href is refused with a correction, not a guess", () => {
  // The lever. Without this a hallucinated link is indistinguishable from a real
  // one until a user clicks it.
  const res = readGuide("/help/made/up");
  assert.ok("error" in res, "readGuide accepted an invented href");
  assert.match(res.error, /never construct/i);
  assert.ok(res.known.length > 0, "the refusal should show her what does exist");
});

test("a plausible-but-wrong href is refused too", () => {
  // The dangerous shape: right section, wrong slug. A prefix match would let it
  // through and send someone to the wrong guide.
  const res = readGuide("/help/reference/what-revenue-means-exactly");
  assert.ok("error" in res);
});

test("a real href returns the full text, not a summary", () => {
  const res = readGuide("/help/reference/what-revenue-means");
  assert.ok(!("error" in res));
  if ("error" in res) return;
  assert.equal(res.href, "/help/reference/what-revenue-means");
  assert.ok(res.text.length > 800, "get_doc should return more than the excerpt");
  assert.ok(!res.text.includes("]("), "a markdown link survived into the model's input");
});

test("requirements are reported so she doesn't send someone to a locked screen", () => {
  const hits = findGuides("automation recipes", 4, ALL_PLUGINS);
  const recipe = hits.find((h) => h.href === "/help/strategy/automation-recipes");
  assert.ok(recipe, "expected the automation recipes guide");
  assert.ok(recipe.requirements.length > 0, "this guide is gated and should say so");
  assert.ok(
    recipe.requirements.some((r) => r.includes("Automation")),
    `expected a plugin requirement, got: ${recipe.requirements.join(", ")}`,
  );
});

test("availability reflects THIS workspace, not the article", () => {
  // Same article, two shops: one with Automation on, one without. She must tell
  // the second that it's switched off rather than walking them through a
  // feature they cannot reach.
  const withPlugin = findGuides("automation recipes", 4, ALL_PLUGINS);
  const without = findGuides("automation recipes", 4, ALL_PLUGINS.filter((p) => p !== "automation"));
  const a = withPlugin.find((h) => h.href === "/help/strategy/automation-recipes");
  const b = without.find((h) => h.href === "/help/strategy/automation-recipes");
  assert.equal(a?.available, true);
  assert.equal(b?.available, false, "a switched-off plugin must make the guide unavailable");
});

test("an ungated guide is always available", () => {
  const hits = findGuides("what does revenue mean", 4, []);
  assert.equal(hits[0].available, true, "a guide with no requirements can't be unavailable");
});

test("a question the guides don't cover returns nothing rather than a near-miss", () => {
  // Better she says "not covered" than confidently cites the closest article.
  assert.deepEqual(findGuides("quantum entanglement", 4, ALL_PLUGINS), []);
});
