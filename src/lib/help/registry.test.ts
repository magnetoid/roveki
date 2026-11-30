import { test } from "node:test";
import assert from "node:assert/strict";
import { HELP_SECTIONS } from "./sections";
import { allArticles, getArticle, getArticleByHref, articleForRoute, relatedTo, neighbours, helpHref } from "./registry";
import { isCleanSlug } from "./slug";
import { ROADMAP, pendingSlugs } from "./roadmap";
import { HELP_ICON_NAMES } from "@/components/help/help-icon";

/**
 * Structural integrity of the guides.
 *
 * These are cheap and they catch the failure mode that documentation actually
 * has: not being wrong on the day it's written, but rotting quietly afterwards.
 * A cross-link to a renamed article, a duplicate slug, two articles claiming the
 * same page — none of those produce an error anywhere, they just produce a worse
 * experience that nobody reports.
 */

test("every section has a unique, clean id and real copy", () => {
  const seen = new Set<string>();
  for (const s of HELP_SECTIONS) {
    assert.ok(isCleanSlug(s.id), `section id must be kebab-case: ${s.id}`);
    assert.ok(!seen.has(s.id), `duplicate section id: ${s.id}`);
    seen.add(s.id);
    assert.ok(s.title.trim().length > 0, `${s.id} needs a title`);
    assert.ok(s.summary.trim().length > 0, `${s.id} needs a summary`);
  }
});

test("every section icon resolves — no section silently falls back", () => {
  // helpIcon() returns a default rather than throwing, so a typo'd name would
  // ship a wrong-but-plausible icon and nobody would notice.
  for (const s of HELP_SECTIONS) {
    assert.ok(HELP_ICON_NAMES.includes(s.icon), `unknown icon "${s.icon}" on section ${s.id}`);
  }
});

test("article hrefs are unique across the whole corpus", () => {
  const seen = new Set<string>();
  for (const { href } of allArticles()) {
    assert.ok(!seen.has(href), `duplicate article href: ${href}`);
    seen.add(href);
  }
});

test("every article slug is clean, and resolves from its own href", () => {
  for (const { section, article, href } of allArticles()) {
    assert.ok(isCleanSlug(article.slug), `article slug must be kebab-case: ${article.slug}`);
    assert.equal(href, helpHref(section.id, article.slug));
    assert.ok(getArticle(section.id, article.slug), `getArticle failed for ${href}`);
    assert.ok(getArticleByHref(href), `getArticleByHref failed for ${href}`);
  }
});

test("every article carries a summary and enough keywords to be findable", () => {
  for (const { article, href } of allArticles()) {
    assert.ok(article.summary.trim().length > 0, `${href} needs a summary`);
    assert.ok(
      article.summary.length <= 160,
      `${href} summary is ${article.summary.length} chars — it has to fit a card and a search row`,
    );
    assert.ok(article.keywords.length >= 3, `${href} needs at least 3 keywords (has ${article.keywords.length})`);
    assert.ok(article.body.length > 0, `${href} has no body`);
  }
});

test("every 'related' link names a real or planned article, never a typo", () => {
  // The single most likely thing to rot: an article is renamed and everything
  // pointing at it keeps the old slug. relatedTo() drops unknown slugs silently,
  // so without this the links would just vanish from the page.
  //
  // Forward references ARE allowed — the corpus ships over several releases and
  // the relationships are known before the targets are written. The roadmap is
  // what keeps that safe: a planned slug passes, a mistyped one does not.
  const known = new Set(ROADMAP);
  const bad: string[] = [];
  for (const hit of allArticles()) {
    for (const slug of hit.article.related ?? []) {
      if (!known.has(slug)) bad.push(`${slug} (in ${hit.href})`);
    }
    assert.ok(!(hit.article.related ?? []).includes(hit.article.slug), `${hit.href} lists itself as related`);
  }
  assert.deepEqual(bad, [], `related links to slugs that are neither live nor planned:\n  ${bad.join("\n  ")}`);
});

test("relatedTo only ever returns articles that exist", () => {
  // The rendering side of the rule above: a forward reference must not produce a
  // dead link on the page.
  for (const hit of allArticles()) {
    for (const r of relatedTo(hit)) assert.ok(getArticleByHref(r.href), `${hit.href} rendered a dead related link`);
  }
});

test("every live article is on the roadmap, and the roadmap has no duplicates", () => {
  // Catches an article whose slug drifted from the plan — it would still render,
  // but nothing else would be able to link to it by the name people expect.
  assert.equal(new Set(ROADMAP).size, ROADMAP.length, "duplicate slug in ROADMAP");
  const planned = new Set(ROADMAP);
  const orphans = allArticles().map((a) => a.article.slug).filter((s) => !planned.has(s));
  assert.deepEqual(orphans, [], "these articles exist but aren't on the roadmap — add them to roadmap.ts");
});

test("the roadmap is fully written — every planned article exists", () => {
  // This was a shrinking ratchet while the corpus phased in over eight releases.
  // It has reached zero, so it becomes an equality: from here a planned-but-
  // missing article is a failure, not a countdown. Adding to ROADMAP without
  // writing the article now fails the build immediately, which is the point —
  // a forward reference that never lands is exactly how a dead cross-link ships.
  assert.deepEqual(pendingSlugs(), [], "these are on the roadmap but not written");
});

test("no two articles claim the same app route", () => {
  // articleForRoute takes the first match, so a duplicate would make the "?"
  // button's answer depend on the order sections happen to be declared in.
  const claimed = new Map<string, string>();
  for (const { article, href } of allArticles()) {
    for (const route of article.routes ?? []) {
      const prior = claimed.get(route);
      assert.equal(prior, undefined, `${route} is claimed by both ${prior} and ${href}`);
      claimed.set(route, href);
    }
  }
});

test("heading anchors are unique within an article", () => {
  // Two headings sharing an id makes the contents list jump to the wrong one.
  for (const { article, href } of allArticles()) {
    const ids = article.body.filter((b) => b.t === "h").map((b) => (b as { id: string }).id);
    assert.equal(new Set(ids).size, ids.length, `${href} has duplicate heading ids: ${ids.join(", ")}`);
    for (const id of ids) assert.ok(isCleanSlug(id), `${href} heading id must be kebab-case: ${id}`);
  }
});

test("articleForRoute refuses to answer while you're reading a guide", () => {
  // Offering "read the guide for this page" on a guide page is a loop.
  assert.equal(articleForRoute("/help"), null);
  assert.equal(articleForRoute("/help/start/what-is-this-app"), null);
});

test("articleForRoute falls back by prefix, exact match winning", () => {
  const withRoute = allArticles().find((a) => (a.article.routes ?? []).length > 0);
  assert.ok(withRoute, "expected at least one article to document a route");
  const route = withRoute.article.routes![0];
  assert.equal(articleForRoute(route)?.href, withRoute.href);
  // A deeper path under the same first segment resolves to the same article.
  assert.equal(articleForRoute(`${route}/something/deeper`)?.href, withRoute.href);
});

test("an unknown href resolves to null — the guard on invented links", () => {
  // An AI agent may only cite hrefs a tool handed it. This is the check that makes a
  // guessed link fail loudly inside the tool loop instead of 404ing a user.
  assert.equal(getArticleByHref("/help/made/up"), null);
  assert.equal(getArticleByHref("/help/start/not-a-real-article"), null);
  assert.equal(getArticleByHref(""), null);
});

test("a query string or fragment doesn't break href resolution", () => {
  const first = allArticles()[0];
  assert.equal(getArticleByHref(`${first.href}#some-heading`)?.href, first.href);
  assert.equal(getArticleByHref(`${first.href}?from=agent`)?.href, first.href);
});

test("prev/next walk a section and stop at its ends", () => {
  for (const s of HELP_SECTIONS) {
    if (s.articles.length < 2) continue;
    const firstHit = getArticle(s.id, s.articles[0].slug)!;
    const lastHit = getArticle(s.id, s.articles[s.articles.length - 1].slug)!;
    assert.equal(neighbours(firstHit).prev, null, `${s.id} first article should have no previous`);
    assert.ok(neighbours(firstHit).next, `${s.id} first article should have a next`);
    assert.equal(neighbours(lastHit).next, null, `${s.id} last article should have no next`);
  }
});

test("the corpus is not accidentally empty", () => {
  // Same instinct as the route-auth manifest's count assertion: a barrel that
  // stops exporting would otherwise ship an empty guides site that still builds.
  assert.ok(allArticles().length >= 15, `only ${allArticles().length} articles — did a section stop being exported?`);
  assert.ok(HELP_SECTIONS.length >= 3);
});
