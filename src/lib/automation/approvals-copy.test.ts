import test from "node:test";
import assert from "node:assert/strict";
import {
  BULK_APPROVE_MAX,
  approvalsHeadline,
  approvalsSupport,
  bulkApproveCount,
  bulkApproveLabel,
  bulkConfirm,
  bulkOutcome,
  capNote,
  draftStatus,
  oldestState,
  orderContext,
  waitedPhrase,
  type QueueTotals,
} from "./approvals-copy";

const CAP_OFF = { enabled: false, maxSends: 3, periodDays: 7 };

const totals = (over: Partial<QueueTotals> = {}): QueueTotals => ({
  waiting: 0,
  flows: 0,
  doNotContact: 0,
  unsubscribed: 0,
  capped: 0,
  oldestDays: null,
  cap: CAP_OFF,
  ...over,
});

/* ---------------------------------------------------------- headline --- */

test("an empty queue says the work is done, not '0 messages'", () => {
  assert.equal(
    approvalsHeadline(totals()),
    "Nothing is waiting. Every automation draft has been approved, edited or skipped.",
  );
});

test("the headline is singular at one and names the flow spread only above one", () => {
  assert.equal(approvalsHeadline(totals({ waiting: 1, flows: 1 })), "1 message is waiting for you.");
  assert.equal(approvalsHeadline(totals({ waiting: 6, flows: 1 })), "6 messages are waiting for you.");
  assert.equal(
    approvalsHeadline(totals({ waiting: 6, flows: 3 })),
    "6 messages are waiting for you, across 3 automations.",
  );
});

/* ----------------------------------------------------------- support --- */

test("the approval-first policy is always stated, even on an empty queue", () => {
  assert.equal(approvalsSupport(totals()), "Nothing sends until you approve it — automations only draft.");
});

test("zero counts are omitted rather than printed as reassurance", () => {
  const s = approvalsSupport(totals({ waiting: 4, flows: 1, oldestDays: 1 }));
  assert.ok(!s.includes("0 "));
  assert.ok(!s.includes("skipped"));
  assert.ok(!s.includes("expires"));
});

test("consent blocks are broken down, and only the non-zero halves are listed", () => {
  const both = approvalsSupport(totals({ waiting: 9, flows: 2, unsubscribed: 2, doNotContact: 1 }));
  assert.ok(both.includes("3 will be skipped on approval: 2 unsubscribed, 1 do-not-contact."));
  const oneSided = approvalsSupport(totals({ waiting: 9, flows: 2, doNotContact: 1 }));
  assert.ok(oneSided.includes("1 will be skipped on approval: 1 do-not-contact."));
  assert.ok(!oneSided.includes("unsubscribed"));
});

test("the cap sentence appears only when the cap is switched on", () => {
  const off = approvalsSupport(totals({ waiting: 5, flows: 1, capped: 2 }));
  assert.ok(!off.includes("frequency cap"));
  const on = approvalsSupport(
    totals({ waiting: 5, flows: 1, capped: 2, cap: { enabled: true, maxSends: 3, periodDays: 7 } }),
  );
  assert.ok(on.includes("2 are over the frequency cap (max 3 sends per 7 days) and will be skipped."));
});

test("the age sentence says nothing expires a draft — the engine has no such sweep", () => {
  assert.ok(!approvalsSupport(totals({ waiting: 2, flows: 1, oldestDays: 2 })).includes("waiting"));
  const stale = approvalsSupport(totals({ waiting: 2, flows: 1, oldestDays: 9 }));
  assert.ok(stale.includes("The oldest has been waiting 9 days — nothing expires a draft"));
});

/* ------------------------------------------------------- data health --- */

test("the cap note names the cap when on and says it is off when off", () => {
  assert.equal(capNote({ enabled: true, maxSends: 4, periodDays: 14 }), "Frequency cap: 4 sends per 14 days.");
  assert.equal(capNote(CAP_OFF), "Frequency cap is off — nothing throttles these sends.");
});

test("an empty queue reads as fresh, and staleness only starts at two days", () => {
  assert.equal(oldestState(null), "ok");
  assert.equal(oldestState(1), "ok");
  assert.equal(oldestState(2), "warn");
  assert.equal(oldestState(6), "warn");
  assert.equal(oldestState(7), "stale");
});

/* --------------------------------------------------------- per card --- */

test("waiting time is a duration, not a moment", () => {
  assert.equal(waitedPhrase(0), "waiting since today");
  assert.equal(waitedPhrase(1), "waiting 1 day");
  assert.equal(waitedPhrase(4), "waiting 4 days");
});

test("consent outranks age in the card's one status slot", () => {
  assert.deepEqual(draftStatus({ block: "unsubscribed", waitedDays: 12 }), {
    text: "will skip — unsubscribed",
    tone: "risk",
  });
  assert.deepEqual(draftStatus({ block: "do_not_contact", waitedDays: 0 }), {
    text: "will skip — do not contact",
    tone: "risk",
  });
  assert.deepEqual(draftStatus({ block: "over_cap", waitedDays: 0 }), {
    text: "will skip — over the frequency cap",
    tone: "risk",
  });
});

test("a clear draft escalates its tone with age but never claims it will expire", () => {
  assert.deepEqual(draftStatus({ block: null, waitedDays: 1 }), { text: "waiting 1 day", tone: "neutral" });
  assert.deepEqual(draftStatus({ block: null, waitedDays: 3 }), { text: "waiting 3 days", tone: "warn" });
  assert.deepEqual(draftStatus({ block: null, waitedDays: 8 }), { text: "waiting 8 days", tone: "risk" });
});

test("order context reports real trading history, and says so when there is none", () => {
  assert.equal(
    orderContext({ paidOrders: 14, spend: "£8,240", lastOrder: "62 days ago" }),
    "14 paid orders · £8,240 · last ordered 62 days ago",
  );
  assert.equal(orderContext({ paidOrders: 1, spend: "£210", lastOrder: null }), "1 paid order · £210");
  assert.equal(
    orderContext({ paidOrders: 0, spend: "£0", lastOrder: null }),
    "No order history — this draft came from the flow's template.",
  );
});

/* ------------------------------------------------------------- bulk --- */

test("the bulk button promises only what one batch can dispatch", () => {
  assert.equal(bulkApproveLabel(2), "Approve all (2)");
  assert.equal(bulkApproveCount(2), 2);
  assert.equal(bulkApproveLabel(60), `Approve oldest ${BULK_APPROVE_MAX}`);
  assert.equal(bulkApproveCount(60), BULK_APPROVE_MAX);
});

test("the confirm names the count and warns the per-row checks still apply", () => {
  const q = bulkConfirm(2);
  assert.ok(q.startsWith("Send 2 drafted messages now?"));
  assert.ok(q.includes("skipped, not sent"));
  assert.ok(bulkConfirm(1).startsWith("Send 1 drafted message now?"));
});

test("the outcome tally always prints sent and omits what did not happen", () => {
  assert.equal(bulkOutcome({ sent: 6, skipped: 0, failed: 0 }), "6 sent");
  assert.equal(bulkOutcome({ sent: 0, skipped: 2, failed: 1 }), "0 sent · 2 skipped · 1 failed");
});
