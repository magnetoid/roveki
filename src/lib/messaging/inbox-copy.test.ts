import test from "node:test";
import assert from "node:assert/strict";
import { accountStanding, groundingCaption, callDuration, mailFreshness } from "./inbox-copy";

const NOW = Date.parse("2026-09-11T10:00:00Z");

test("an overdue account states the lateness and the cycle it is late against", () => {
  assert.equal(
    accountStanding({ reorderStatus: "overdue", daysUntilDue: -21, medianCycleDays: 41, reorderConfidence: "high" }),
    "They are 21 days overdue to reorder on a 41-day cycle.",
  );
});

test("a low-confidence median is not spoken as if it were a known cadence", () => {
  // The column exists to stop a quarterly buyer being narrated like a weekly
  // clinic — the lateness is still stated, the cycle is not.
  assert.equal(
    accountStanding({ reorderStatus: "overdue", daysUntilDue: -21, medianCycleDays: 41, reorderConfidence: "low" }),
    "They are 21 days overdue to reorder.",
  );
  assert.equal(
    accountStanding({ reorderStatus: "overdue", daysUntilDue: -1, medianCycleDays: null, reorderConfidence: "high" }),
    "They are 1 day overdue to reorder.",
  );
});

test("a due account counts down; one with no established rhythm says nothing", () => {
  assert.equal(
    accountStanding({ reorderStatus: "due_soon", daysUntilDue: 4, medianCycleDays: 41, reorderConfidence: "medium" }),
    "Their next order is due in 4 days on a 41-day cycle.",
  );
  assert.equal(
    accountStanding({ reorderStatus: "due_soon", daysUntilDue: 0, medianCycleDays: null, reorderConfidence: null }),
    "Their next order is due today.",
  );
  // not_yet / unknown / a first-time buyer: silence beats a hedge.
  assert.equal(
    accountStanding({ reorderStatus: "not_yet", daysUntilDue: 30, medianCycleDays: 41, reorderConfidence: "high" }),
    null,
  );
  assert.equal(
    accountStanding({ reorderStatus: null, daysUntilDue: null, medianCycleDays: null, reorderConfidence: null }),
    null,
  );
});

test("the grounding caption is arithmetic over a count, and admits when there is none", () => {
  assert.equal(groundingCaption(31, "2026-08-30T09:00:00Z"), "grounded in 31 orders");
  assert.equal(groundingCaption(1, "2026-08-30T09:00:00Z"), "grounded in 1 order");
  assert.equal(groundingCaption(0, null), "no order history to ground this in");
  assert.equal(groundingCaption(null, null), "no order history to ground this in");
  // A count with no dated order behind it is a metrics row that never
  // recomputed — claiming it as grounding would be the exact lie this prevents.
  assert.equal(groundingCaption(31, null), "no order history to ground this in");
});

test("call duration reads in the unit the length deserves, and null stays null", () => {
  assert.equal(callDuration(45), "45 sec");
  assert.equal(callDuration(244), "4 min");
  assert.equal(callDuration(3_900), "1 h 05 min");
  // A manually logged call has no duration anywhere in the schema.
  assert.equal(callDuration(null), null);
  assert.equal(callDuration(0), null);
});

test("mail freshness colours the poller and names an erroring mailbox", () => {
  const fresh = mailFreshness({ accounts: 2, lastPolledAt: new Date(NOW - 4 * 60_000), erroring: 0 }, NOW);
  assert.deepEqual(fresh, { state: "ok", line: "Mail last checked 4 min ago", error: null });

  const late = mailFreshness({ accounts: 2, lastPolledAt: new Date(NOW - 45 * 60_000), erroring: 0 }, NOW);
  assert.equal(late?.state, "warn");
  assert.equal(late?.line, "Mail last checked 45 min ago");

  const dead = mailFreshness({ accounts: 2, lastPolledAt: new Date(NOW - 5 * 3_600_000), erroring: 1 }, NOW);
  assert.equal(dead?.state, "stale");
  assert.equal(dead?.line, "Mail last checked 5 h ago");
  assert.equal(dead?.error, "1 mailbox is erroring — check Settings → Mailboxes");

  const never = mailFreshness({ accounts: 1, lastPolledAt: null, erroring: 2 }, NOW);
  assert.equal(never?.state, "stale");
  assert.equal(never?.line, "Mail has never been checked");
  assert.equal(never?.error, "2 mailboxes are erroring — check Settings → Mailboxes");
});

test("a workspace with no email accounts gets no freshness line at all", () => {
  // Nothing polls, so there is no staleness to report — an amber "never
  // checked" here would be a warning about a feature nobody set up.
  assert.equal(mailFreshness({ accounts: 0, lastPolledAt: null, erroring: 0 }, NOW), null);
});
