import { test } from "node:test";
import assert from "node:assert/strict";
import { ROUTE_GUIDES, guideForRoute } from "./route-guides";
import { allArticles, getArticleByHref, articleForRoute } from "./registry";

/**
 * ROUTE_GUIDES is a hand-listed copy of what the registry already knows, kept
 * separate only so the "?" button doesn't drag the whole corpus into the client
 * bundle. These tests are the price of that copy — without them it is just
 * duplication waiting to rot.
 *
 * Both directions matter. A stale entry sends someone to a guide that no longer
 * exists; a missing one silently hides the tab on a page that does have a guide.
 */

test("every route-guide entry points at a real article", () => {
  const bad: string[] = [];
  for (const [route, guide] of Object.entries(ROUTE_GUIDES)) {
    if (!getArticleByHref(guide.href)) bad.push(`${route} -> ${guide.href}`);
  }
  assert.deepEqual(bad, [], "route-guides.ts points at articles that don't exist");
});

test("the copied title, summary and section match the article exactly", () => {
  // Not pedantry: the tab shows these before you click, so a drifted summary
  // promises something the article doesn't deliver.
  const bad: string[] = [];
  for (const [route, guide] of Object.entries(ROUTE_GUIDES)) {
    const hit = getArticleByHref(guide.href);
    if (!hit) continue;
    if (hit.article.title !== guide.title) bad.push(`${route}: title "${guide.title}" != "${hit.article.title}"`);
    if (hit.article.summary !== guide.summary) bad.push(`${route}: summary is out of date`);
    if (hit.section.title !== guide.section) bad.push(`${route}: section "${guide.section}" != "${hit.section.title}"`);
  }
  assert.deepEqual(bad, [], `route-guides.ts has drifted from the articles:\n  ${bad.join("\n  ")}`);
});

test("every route an article claims has a route-guide entry", () => {
  // The reverse direction. Without this, adding `routes` to an article would
  // quietly fail to surface the tab and nobody would notice.
  const bad: string[] = [];
  for (const { article, href } of allArticles()) {
    for (const route of article.routes ?? []) {
      if (!ROUTE_GUIDES[route]) bad.push(`${route} (claimed by ${href}) is missing from route-guides.ts`);
    }
  }
  assert.deepEqual(bad, [], `add these to ROUTE_GUIDES:\n  ${bad.join("\n  ")}`);
});

test("the client-safe lookup agrees with the registry", () => {
  // Two implementations of the same prefix walk. If they disagree, the "?" tab
  // and anything server-side would answer differently for the same page.
  for (const route of Object.keys(ROUTE_GUIDES)) {
    assert.equal(guideForRoute(route)?.href, articleForRoute(route)?.href, `disagreement on ${route}`);
  }
});

test("it refuses to answer while you're reading a guide", () => {
  assert.equal(guideForRoute("/help"), null);
  assert.equal(guideForRoute("/help/start/what-is-this-app"), null);
});

test("it falls back by prefix, exact match winning", () => {
  // A contact detail page has no entry of its own but should still find the
  // guide for /contacts/duplicates' parent section where one applies.
  assert.equal(guideForRoute("/admin/roles")?.href, "/help/start/who-sees-what");
  assert.equal(guideForRoute("/contacts/duplicates")?.href, "/help/reference/how-customers-are-identified");
  // /automation resolves to the marketing guide, not the strategy one: someone
  // inside the builder wants to know how to work it. The strategy article is the
  // ideas, and is reached by reading rather than by the "?" button.
  assert.equal(guideForRoute("/automation/42/build")?.href, "/help/marketing/build-an-automation");
});

test("an undocumented page gets null, not a wrong answer", () => {
  // The tab hides rather than pointing somewhere unrelated.
  assert.equal(guideForRoute("/nonexistent-page"), null);
  assert.equal(guideForRoute("/"), null);
});
