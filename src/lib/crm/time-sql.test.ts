// → src/lib/crm/time-sql.test.ts (audit #25/#26 helpers + London day math)
import { test } from "node:test";
import assert from "node:assert/strict";
import { londonToday, londonQuarterStart, londonDayStart, londonDayAfter } from "@/lib/crm/time-sql";

/**
 * REGRESSIONS (#25/#26): "today" and the current quarter were derived from
 * SERVER-LOCAL (UTC) Date parts, so during British Summer Time the first hour of
 * a London day / quarter fell into the previous one. These helpers compute both
 * in Europe/London regardless of server timezone.
 */

test("londonToday rolls over at London midnight, not UTC midnight (BST)", () => {
  // 23:30 UTC on 2026-07-01 is 00:30 BST on 2026-07-02 in London.
  assert.equal(londonToday(new Date("2026-07-01T23:30:00Z")), "2026-07-02");
  // Mid-day is unambiguous.
  assert.equal(londonToday(new Date("2026-07-01T12:00:00Z")), "2026-07-01");
});

test("londonQuarterStart puts the first BST hour of a quarter in the right quarter", () => {
  // 23:30 UTC on 2026-06-30 is 00:30 BST on 2026-07-01 → Q3 starts 1 July London,
  // which is 2026-06-30T23:00:00Z (BST = UTC+1). Server-local UTC parts would have
  // read June → Q2 (1 April).
  assert.equal(londonQuarterStart(new Date("2026-06-30T23:30:00Z")).toISOString(), "2026-06-30T23:00:00.000Z");
  // A GMT (winter) quarter boundary: Q1 starts 1 Jan, no offset.
  assert.equal(londonQuarterStart(new Date("2026-02-15T09:00:00Z")).toISOString(), "2026-01-01T00:00:00.000Z");
});

test("londonDayStart/After bracket a full London calendar day (DST-safe)", () => {
  const start = londonDayStart("2026-07-01")!;
  const after = londonDayAfter("2026-07-01")!;
  assert.equal(start.toISOString(), "2026-06-30T23:00:00.000Z", "BST day starts at 23:00Z the prior day");
  assert.equal(after.toISOString(), "2026-07-01T23:00:00.000Z");
  assert.equal(after.getTime() - start.getTime(), 86_400_000, "24h across a non-transition BST day");
});
