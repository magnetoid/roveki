import { test } from "node:test";
import assert from "node:assert/strict";
import { monthWindows } from "./sync";

/**
 * The month-windowed backfills (syncContacts, syncOrderDetails) walk history a
 * month at a time. Both bounds they send are EXCLUSIVE — WooCommerce hands
 * `after` and `before` to WP_Date_Query, which defaults `inclusive` to false —
 * and the windows used to share an instant: one ended at `before: <1st,
 * 00:00:00>` and the next began at `after: <the same instant>`.
 *
 * An order created exactly then belonged to neither. It was simply never
 * fetched: its billing details never reached customer_contact, and its shipping,
 * coupons and refund never reached woo_orders. Nothing reported a gap, because
 * from either window's point of view the order was outside it.
 *
 * The test that matters is the last one — it doesn't check the boundary cases
 * someone thought of, it walks every window seam and asserts that no instant can
 * fall through. A hand-picked example only proves the example.
 */

/** WooCommerce/WP_Date_Query semantics: both bounds exclusive. */
const covers = (win: { after: string; before: string }, at: Date) =>
  at > new Date(win.after) && at < new Date(win.before);

test("windows span the requested range, oldest first, snapped to month starts", () => {
  const wins = monthWindows(new Date(Date.UTC(2024, 0, 17)), new Date(Date.UTC(2024, 3, 9)));
  assert.equal(wins.length, 4, "Jan through Apr");
  // The first window reaches back to the START of the month containing `from`,
  // so an order earlier that month is not skipped by the caller's rounder date.
  assert.ok(new Date(wins[0]!.after) <= new Date(Date.UTC(2024, 0, 1)));
  assert.equal(wins[3]!.before, new Date(Date.UTC(2024, 4, 1)).toISOString());
  for (let i = 1; i < wins.length; i++) {
    assert.ok(new Date(wins[i]!.after) < new Date(wins[i]!.before), "each window is non-empty");
    assert.ok(new Date(wins[i - 1]!.before) > new Date(wins[i]!.after), "consecutive windows OVERLAP, never abut");
  }
});

test("REGRESSION: midnight on the 1st is fetched, not skipped by both windows", () => {
  const wins = monthWindows(new Date(Date.UTC(2024, 0, 1)), new Date(Date.UTC(2024, 2, 15)));
  const boundary = new Date(Date.UTC(2024, 1, 1)); // 2024-02-01T00:00:00.000Z
  const hits = wins.filter((w) => covers(w, boundary));
  assert.ok(hits.length >= 1, "an order at exactly 00:00:00 on the 1st must land in a window");

  // And the pre-fix arrangement — windows that abut on the same instant — is
  // what this must never go back to. Modelled directly so the assertion is about
  // the semantics, not about my arithmetic.
  const abutting = [
    { after: new Date(Date.UTC(2024, 0, 1)).toISOString(), before: new Date(Date.UTC(2024, 1, 1)).toISOString() },
    { after: new Date(Date.UTC(2024, 1, 1)).toISOString(), before: new Date(Date.UTC(2024, 2, 1)).toISOString() },
  ];
  assert.equal(abutting.filter((w) => covers(w, boundary)).length, 0, "the old shape really did drop it");
});

test("the last second of a month is fetched too (overlap, never a gap)", () => {
  const wins = monthWindows(new Date(Date.UTC(2024, 0, 1)), new Date(Date.UTC(2024, 2, 15)));
  const lastSecond = new Date(Date.UTC(2024, 0, 31, 23, 59, 59));
  assert.ok(wins.some((w) => covers(w, lastSecond)), "23:59:59 on the last day is covered");
});

test("no instant anywhere in the range falls between two windows", () => {
  // The real assertion. Every seam, every second either side of it, across a
  // range that includes February in a leap year, a 31-day month followed by a
  // 30-day one, and a year rollover.
  const from = new Date(Date.UTC(2023, 10, 1));
  const now = new Date(Date.UTC(2024, 6, 15));
  const wins = monthWindows(from, now);

  const uncovered: string[] = [];
  for (let i = 1; i < wins.length; i++) {
    const seam = new Date(wins[i - 1]!.before);
    for (const offset of [-2000, -1000, -1, 0, 1, 1000, 2000]) {
      const at = new Date(seam.getTime() + offset);
      if (!wins.some((w) => covers(w, at))) uncovered.push(at.toISOString());
    }
  }
  assert.deepEqual(uncovered, [], `these instants belong to no window and would never be fetched:\n${uncovered.join("\n")}`);
});

test("a range inside a single month still produces one usable window", () => {
  const wins = monthWindows(new Date(Date.UTC(2024, 5, 10)), new Date(Date.UTC(2024, 5, 20)));
  assert.equal(wins.length, 1);
  assert.ok(covers(wins[0]!, new Date(Date.UTC(2024, 5, 15))));
});
