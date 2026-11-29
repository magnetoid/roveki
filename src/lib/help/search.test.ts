import { test } from "node:test";
import assert from "node:assert/strict";
import { searchHelp } from "./search";
import { decodeSlug, isCleanSlug } from "./slug";
import { gateLabel, gateTone } from "./gates";
import { tocFor } from "./toc";
import { articleToPlainText, stripInline } from "./plain-text";
import { getArticleByHref, allArticles } from "./registry";

/* --------------------------------- search -------------------------------- */

test("finds the VAT article by the word people actually type", () => {
  // The single most-reported confusion in this app. If typing "vat" doesn't put
  // that article first, the guides have failed at their main job.
  const hits = searchHelp("vat");
  assert.ok(hits.length > 0, "no results for 'vat'");
  assert.equal(hits[0].href, "/help/reference/what-revenue-means");
});

test("finds by keyword even when the word is nowhere in the prose", () => {
  // "can't see" is how someone describes a missing menu item; the article is
  // titled "Roles, plugins, and why a screen is missing".
  const hits = searchHelp("can't see");
  assert.ok(
    hits.some((h) => h.href === "/help/start/who-sees-what"),
    `expected the access article, got: ${hits.map((h) => h.href).join(", ")}`,
  );
});

test("a natural question finds the right guide, not one that shares a filler word", () => {
  // Both surfaces take sentences: the /help search box, and an AI agent passing the
  // user's question straight through. Before filler words were dropped, "what
  // does revenue mean" ranked "What this CRM is" first (on "what") and
  // ELIMINATED the correct article, because "does" appears in no guide and every
  // term has to match. Two failures from one cause.
  const cases: [string, string][] = [
    ["what does revenue mean", "/help/reference/what-revenue-means"],
    ["why cant I see orders", "/help/start/who-sees-what"],
    ["merge duplicate contacts", "/help/everyday/merge-duplicates"],
  ];
  for (const [q, want] of cases) {
    const hits = searchHelp(q, 3);
    assert.equal(hits[0]?.href, want, `"${q}" ranked ${hits.map((h) => h.href).join(", ")}`);
  }
});

test("a short term doesn't match the middle of a longer word", () => {
  // How the VAT test above started failing: "vat" is inside "pri-VAT-e", so
  // "Notes and what stays private" matched on both its title and a keyword, and
  // a title hit outweighs the VAT article's keyword hit. Plain substring
  // matching makes every short query a lottery — and short queries are the
  // common case.
  const hits = searchHelp("vat", 10).map((h) => h.href);
  assert.ok(!hits.includes("/help/everyday/notes-and-mentions"), `"private" matched "vat": ${hits.join(", ")}`);
});

test("but a prefix still finds the longer word", () => {
  // The useful half of substring matching, deliberately kept: nobody types the
  // plural, and as-you-type search would be useless without it.
  assert.ok(
    searchHelp("duplicat", 10).some((h) => h.href === "/help/everyday/merge-duplicates"),
    "a word prefix stopped matching",
  );
});

test("an apostrophe doesn't change what you find", () => {
  // normalise() collapsed punctuation before stripping apostrophes, so "can't"
  // became "can t" — a stray one-letter token that matches almost any body text,
  // while the real word never formed. Three things broke silently: nobody could
  // match the keyword written as "can't see", the "cant"/"dont" stopwords were
  // unreachable, and the two spellings scored differently.
  const withApostrophe = searchHelp("can't see", 5).map((h) => h.href);
  const without = searchHelp("cant see", 5).map((h) => h.href);
  assert.deepEqual(withApostrophe, without, "the two spellings rank differently");
  assert.equal(withApostrophe[0], "/help/start/who-sees-what");
});

test("a multi-word keyword fires even when the query splits it", () => {
  // "can't see" is a phrase an author wrote down to catch this exact question.
  // Scored word-by-word it loses to an article whose title merely ends "…they
  // can see", so the phrase has to count for something — without requiring the
  // words to be adjacent, because real questions put words in between.
  const hits = searchHelp("why can't I see orders", 3);
  assert.equal(hits[0]?.href, "/help/start/who-sees-what", hits.map((h) => h.href).join(", "));
});

test("a query of nothing but filler still searches for something", () => {
  // Dropping every term would leave an empty term list, which would match
  // everything. Falling back to the original terms keeps it bounded instead.
  const hits = searchHelp("how do I", 3);
  assert.ok(hits.length > 0 && hits.length <= 3, `got ${hits.length}`);
});

test("every term must land somewhere — no matching on one word of two", () => {
  // Without this, a two-word query returns everything containing either word and
  // the results look arbitrary.
  assert.deepEqual(searchHelp("vat zzzzznotaword"), []);
});

test("a query shorter than two characters returns nothing", () => {
  assert.deepEqual(searchHelp("v"), []);
  assert.deepEqual(searchHelp(""), []);
  assert.deepEqual(searchHelp("   "), []);
});

test("search is case- and punctuation-insensitive", () => {
  const a = searchHelp("VAT");
  const b = searchHelp("vat");
  const c = searchHelp("  vat!  ");
  assert.deepEqual(a.map((h) => h.href), b.map((h) => h.href));
  assert.deepEqual(b.map((h) => h.href), c.map((h) => h.href));
});

test("the same query always returns the same order", () => {
  // Ties broken on title, so results can't shuffle between renders.
  const once = searchHelp("guide", 10).map((h) => h.href);
  const twice = searchHelp("guide", 10).map((h) => h.href);
  assert.deepEqual(once, twice);
});

test("the limit is respected", () => {
  assert.ok(searchHelp("the", 3).length <= 3);
  assert.ok(searchHelp("the", 1).length <= 1);
});

test("a title match outranks a body mention", () => {
  const hits = searchHelp("glossary", 10);
  assert.ok(hits.length > 0);
  assert.equal(hits[0].href, "/help/reference/glossary");
});

test("every result points at an article that exists", () => {
  for (const hit of searchHelp("the", 20)) {
    assert.ok(getArticleByHref(hit.href), `search returned a dead href: ${hit.href}`);
  }
});

/* ---------------------------------- slug --------------------------------- */

test("decodeSlug never throws, even on a literal percent", () => {
  // The exact shape of the company-404 bug: an already-decoded value containing
  // '%' makes decodeURIComponent throw, which would 500 instead of 404.
  assert.doesNotThrow(() => decodeSlug("100%"));
  assert.equal(decodeSlug("100%"), "100%");
  assert.doesNotThrow(() => decodeSlug("%"));
  assert.doesNotThrow(() => decodeSlug("%zz"));
});

test("decodeSlug decodes and lowercases", () => {
  assert.equal(decodeSlug("What-Is-This-App"), "what-is-this-app");
  assert.equal(decodeSlug("caf%C3%A9"), "café");
});

test("isCleanSlug accepts our slugs and rejects junk", () => {
  assert.ok(isCleanSlug("what-revenue-means"));
  assert.ok(isCleanSlug("glossary"));
  assert.ok(!isCleanSlug("What-Revenue"));
  assert.ok(!isCleanSlug("trailing-"));
  assert.ok(!isCleanSlug("double--dash"));
  assert.ok(!isCleanSlug("../etc/passwd"));
  assert.ok(!isCleanSlug(""));
});

/* ---------------------------------- gates -------------------------------- */

test("gate labels are derived from the live role names, never hard-coded", () => {
  // /about shipped a hand-written roles grid that listed four roles when there
  // were five. Deriving the label means a rename can't leave a lie behind.
  assert.equal(gateLabel({ kind: "role", min: "manager" }), "Manager and above");
  assert.equal(gateLabel({ kind: "admin" }), "Super Admin only");
  assert.equal(gateLabel({ kind: "needs", text: "Twilio connected" }), "Twilio connected");
});

test("a plugin gate names the plugin, never its id", () => {
  const label = gateLabel({ kind: "plugin", id: "landing-pages" });
  assert.equal(label, "Needs the Landing pages plugin");
  assert.ok(!label.includes("landing-pages"), "a raw id leaked into user-facing copy");
});

test("access limits and switchable features are toned differently", () => {
  assert.equal(gateTone({ kind: "role", min: "sales" }), "role");
  assert.equal(gateTone({ kind: "commerce" }), "role");
  assert.equal(gateTone({ kind: "plugin", id: "calls" }), "plugin");
  assert.equal(gateTone({ kind: "needs", text: "x" }), "needs");
});

/* ----------------------------------- toc --------------------------------- */

test("the contents list is the headings, in document order", () => {
  const hit = getArticleByHref("/help/reference/what-revenue-means");
  assert.ok(hit);
  const toc = tocFor(hit.article.body);
  const headings = hit.article.body.filter((b) => b.t === "h");
  assert.equal(toc.length, headings.length);
  assert.deepEqual(toc.map((t) => t.id), headings.map((b) => (b as { id: string }).id));
});

/* ------------------------------- plain text ------------------------------ */

test("flattening strips the inline markdown dialect", () => {
  assert.equal(stripInline("**bold** and *italic* and `code`"), "bold and italic and code");
  assert.equal(stripInline("see [the guide](/help/x)"), "see the guide");
});

test("EVERY article flattens to real prose with no markup left", () => {
  // This is what an AI agent is grounded on. Markup reaching the model wastes tokens
  // and gets echoed back into answers.
  //
  // Checking every article, not a sample: the first version of this test looked
  // at one article and passed, while table cells were leaking `**` the whole
  // time — the flattener stripped inline markdown from paragraphs and bullets
  // but not from table rows, and the one article being checked had no table.
  for (const { article, href } of allArticles()) {
    const text = articleToPlainText(article.body);
    assert.ok(text.length > 100, `${href} flattened suspiciously short`);
    assert.ok(!text.includes("**"), `${href} leaked bold markers`);
    assert.ok(!text.includes("]("), `${href} leaked a markdown link`);
    assert.ok(!/`[^`]+`/.test(text), `${href} leaked code ticks`);
  }
});

test("an excerpt is capped on a word boundary", () => {
  const hit = getArticleByHref("/help/start/what-is-this-app");
  assert.ok(hit);
  const excerpt = articleToPlainText(hit.article.body, 120);
  assert.ok(excerpt.length <= 121, `got ${excerpt.length}`);
  assert.ok(excerpt.endsWith("…"));
  assert.ok(!/\s\S+…$/.test(excerpt.slice(-2)) || !excerpt.slice(0, -1).endsWith(" "));
});
