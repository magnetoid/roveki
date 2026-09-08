import { test } from "node:test";
import assert from "node:assert/strict";
import { countRecentComplaints, type ComplaintView } from "./complaints";

const NOW = new Date("2026-06-29T00:00:00.000Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

function mk(id: number, createdAt: Date | null): ComplaintView {
  return {
    id,
    customerKey: "a@b.com",
    orderId: null,
    category: "other",
    severity: "medium",
    body: "x",
    status: "open",
    createdBy: 1,
    createdAt,
    createdByName: null,
  };
}

test("counts complaints inside the 180-day window", () => {
  const rows = [mk(1, daysAgo(10)), mk(2, daysAgo(170)), mk(3, daysAgo(200))];
  assert.equal(countRecentComplaints(rows, NOW), 2);
});

test("respects a custom window", () => {
  const rows = [mk(1, daysAgo(10)), mk(2, daysAgo(40))];
  assert.equal(countRecentComplaints(rows, NOW, 30), 1);
});

test("ignores rows with null createdAt and is empty-safe", () => {
  assert.equal(countRecentComplaints([mk(1, null)], NOW), 0);
  assert.equal(countRecentComplaints([], NOW), 0);
});

test("includes the boundary (exactly windowDays ago counts)", () => {
  assert.equal(countRecentComplaints([mk(1, daysAgo(180))], NOW, 180), 1);
});
