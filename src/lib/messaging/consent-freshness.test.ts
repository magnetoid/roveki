import { test } from "node:test";
import assert from "node:assert/strict";
import { isConsentStale } from "./consent";

/**
 * When the consent gate must re-read Omnisend rather than trust its mirror.
 *
 * Nothing was ever scheduled to refresh that mirror — it was populated only when
 * someone clicked a button — so an unsubscribe could stay invisible indefinitely
 * while the app kept emailing the person who opted out. These pin the decision
 * of when a cached "subscribed" is too old to act on.
 */

const now = Date.UTC(2026, 6, 30, 12, 0, 0);
const hoursAgo = (h: number) => new Date(now - h * 3_600_000);

test("a recently-synced status is trusted", () => {
  assert.equal(isConsentStale({ syncedAt: hoursAgo(1) }, now), false);
  assert.equal(isConsentStale({ syncedAt: hoursAgo(5) }, now), false);
});

test("a status older than the window is re-read", () => {
  // The asymmetry that sets the window: a stale "subscribed" means emailing
  // someone who opted out; a needless refresh costs one GET.
  assert.equal(isConsentStale({ syncedAt: hoursAgo(7) }, now), true);
  assert.equal(isConsentStale({ syncedAt: hoursAgo(24 * 30) }, now), true);
});

test("a row that has never been synced is stale", () => {
  // This is the dangerous case: the row exists but carries no sync time, so
  // everything on it looks permitted while resting on nothing.
  assert.equal(isConsentStale({ syncedAt: null }, now), true);
  assert.equal(isConsentStale({}, now), true);
});

test("NO row is an answer, not a gap — it must not trigger a lookup", () => {
  // The scheduled bulk pull covers every customer email, so a contact with no
  // row simply isn't in Omnisend. Treating that as stale would fire a lookup on
  // every send to every non-Omnisend contact forever, each returning nothing.
  assert.equal(isConsentStale(null, now), false);
});

test("an unparseable timestamp is treated as stale, not as fresh", () => {
  // Fail toward re-reading: guessing "fresh" from a value we can't read is how a
  // consent gate silently stops gating.
  assert.equal(isConsentStale({ syncedAt: "not-a-date" }, now), true);
});
