import test from "node:test";
import assert from "node:assert/strict";
import {
  agoLabel,
  anonymousSentence,
  anonymousTitle,
  bucketPaths,
  cartClicksClause,
  emptyBoard,
  lastViewedClause,
  liveCadence,
  liveHeadline,
  onSiteClause,
  ordinal,
  pathBucket,
  presenceStoreNote,
  sinceLabel,
  visitClause,
} from "./live-copy";

test("the headline counts people and names the split", () => {
  const h = liveHeadline({ identified: 3, anonymous: 4 });
  assert.equal(h.total, 7);
  assert.equal(h.present, true);
  assert.equal(h.lead, "7 people on the store right now — 3 identified, 4 anonymous.");
});

test("an empty board says so rather than printing a zero", () => {
  const h = liveHeadline({ identified: 0, anonymous: 0 });
  assert.equal(h.total, 0);
  assert.equal(h.present, false);
  assert.equal(h.lead, "Nobody is on the store right now.");
});

test("a zero side is worded, never printed as '0 anonymous'", () => {
  assert.equal(
    liveHeadline({ identified: 2, anonymous: 0 }).lead,
    "2 people on the store right now — all identified.",
  );
  assert.equal(
    liveHeadline({ identified: 0, anonymous: 5 }).lead,
    "5 people on the store right now — none identified yet.",
  );
  assert.equal(liveHeadline({ identified: 1, anonymous: 0 }).lead, "1 person on the store right now — identified.");
  assert.equal(
    liveHeadline({ identified: 0, anonymous: 1 }).lead,
    "1 person on the store right now — not identified yet.",
  );
});

test("the cadence sentence carries the intervals it was given", () => {
  const s = liveCadence({ pollSeconds: 10, heartbeatSeconds: 20, ttlSeconds: 60 });
  assert.match(s, /every 10 seconds/);
  assert.match(s, /every 20 seconds/);
  assert.match(s, /60 seconds after their last beat/);
});

test("ages compact from seconds to hours", () => {
  assert.equal(sinceLabel(0), "0s");
  assert.equal(sinceLabel(4_000), "4s");
  assert.equal(sinceLabel(95_000), "2m");
  assert.equal(sinceLabel(3 * 3_600_000), "3h");
  // A clock that drifted backwards must not print a negative age.
  assert.equal(sinceLabel(-5_000), "0s");
  assert.equal(agoLabel(4_000), "4s ago");
});

test("under a minute on site reads as 'just arrived', not '0 min'", () => {
  assert.equal(onSiteClause(0), "just arrived");
  assert.equal(onSiteClause(59_000), "just arrived");
  assert.equal(onSiteClause(6 * 60_000), "6 min on site");
  assert.equal(onSiteClause(95 * 60_000), "1 hr on site");
  assert.equal(onSiteClause(150 * 60_000), "2 hrs on site");
  // No first-seen timestamp (a record written before firstAt existed) = no clause.
  assert.equal(onSiteClause(null), null);
  assert.equal(onSiteClause(undefined), null);
});

test("ordinals handle the teens", () => {
  assert.equal(ordinal(1), "1st");
  assert.equal(ordinal(2), "2nd");
  assert.equal(ordinal(3), "3rd");
  assert.equal(ordinal(4), "4th");
  assert.equal(ordinal(11), "11th");
  assert.equal(ordinal(12), "12th");
  assert.equal(ordinal(13), "13th");
  assert.equal(ordinal(21), "21st");
  assert.equal(ordinal(112), "112th");
});

test("visit clauses count visits, and the first one says so plainly", () => {
  assert.equal(visitClause(1), "first visit this week");
  assert.equal(visitClause(3), "3rd visit this week");
  // No tracking rows for this contact = no clause, never a fabricated "1st".
  assert.equal(visitClause(0), null);
  assert.equal(visitClause(null), null);
});

test("cart and product clauses claim only what the snippet reports", () => {
  assert.equal(cartClicksClause(1), "1 add-to-cart click");
  assert.equal(cartClicksClause(2), "2 add-to-cart clicks");
  assert.equal(cartClicksClause(0), null);
  assert.equal(cartClicksClause(null), null);
  assert.equal(lastViewedClause("Hydra Peel Refill"), "last viewed Hydra Peel Refill");
  assert.equal(lastViewedClause("  "), null);
  assert.equal(lastViewedClause(null), null);
});

test("paths bucket into carrying phrases, with a home for anything unmatched", () => {
  assert.equal(pathBucket("/"), "on the homepage");
  assert.equal(pathBucket("/blog/how-to-peel"), "on the blog");
  assert.equal(pathBucket("/news"), "on the blog");
  assert.equal(pathBucket("/pricing"), "on pricing");
  assert.equal(pathBucket("/checkout/"), "at checkout");
  assert.equal(pathBucket("/cart?step=2"), "in the cart");
  assert.equal(pathBucket("/basket"), "in the cart");
  assert.equal(pathBucket("/products/hydra-peel-refill"), "on a product page");
  assert.equal(pathBucket("/p/peel-training"), "on a product page");
  assert.equal(pathBucket("/shop/serums"), "on a product page");
  assert.equal(pathBucket("/about"), "on other pages");
  assert.equal(pathBucket(null), "on an unknown page");
  // A bucket must never swallow a longer word: /pricings is not /pricing.
  assert.equal(pathBucket("/pricingsomething"), "on other pages");
});

test("the rollup accounts for every anonymous visitor", () => {
  const paths = ["/blog/a", "/blog/b", "/pricing", "/checkout"];
  const buckets = bucketPaths(paths);
  assert.equal(
    buckets.reduce((a, b) => a + b.count, 0),
    paths.length,
    "the buckets must sum to the number of visitors, or the rollup hides people",
  );
  assert.deepEqual(buckets, [
    { label: "on the blog", count: 2 },
    { label: "at checkout", count: 1 },
    { label: "on pricing", count: 1 },
  ]);
  assert.equal(
    anonymousSentence(buckets),
    "2 on the blog, 1 at checkout and 1 on pricing — identities appear when they share an email.",
  );
});

test("a single bucket needs no list grammar, and no buckets makes no sentence", () => {
  assert.equal(
    anonymousSentence(bucketPaths(["/checkout"])),
    "1 at checkout — identities appear when they share an email.",
  );
  assert.equal(anonymousSentence([]), "");
  assert.equal(anonymousTitle(1), "1 anonymous visitor");
  assert.equal(anonymousTitle(4), "4 anonymous visitors");
});

test("ties break alphabetically so the same visitors always read the same way", () => {
  const a = bucketPaths(["/checkout", "/pricing"]);
  const b = bucketPaths(["/pricing", "/checkout"]);
  assert.deepEqual(a, b);
});

test("an empty board distinguishes a quiet store from a missing snippet", () => {
  assert.match(emptyBoard(true), /the tracking snippet is reporting/);
  assert.match(emptyBoard(false), /never reported/);
  assert.notEqual(emptyBoard(true), emptyBoard(false));
});

test("the presence-store note only fires when presence is per-instance", () => {
  assert.equal(presenceStoreNote(true), null);
  assert.match(String(presenceStoreNote(false)), /treat the count as a minimum/);
});
