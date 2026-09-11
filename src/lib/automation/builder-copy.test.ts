import test from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_COUNTS,
  approvalPreview,
  branchFooter,
  flowStats,
  flowStatus,
  formatWait,
  inFlowRows,
  lockNotice,
  nodeCounters,
  ratePct,
  triggerCadence,
  triggerHeadline,
  triggerKindLabel,
  triggerSubline,
  type NodeCounts,
} from "./builder-copy";
import type { AutomationTrigger } from "./types";

const counts = (over: Partial<NodeCounts> = {}): NodeCounts => ({ ...EMPTY_COUNTS, ...over });

/* ---------------------------------------------------------- top bar --- */

test("a flow that has never run says so instead of printing three zeros", () => {
  const s = flowStats({ enrolled: 0, completed: 0, attributedRevenue: null });
  assert.deepEqual(s.items, []);
  assert.equal(s.note, "Not yet run");
});

test("attributed revenue is dropped when there is none, not shown as zero", () => {
  const s = flowStats({ enrolled: 96, completed: 61, attributedRevenue: null });
  assert.equal(s.note, null);
  assert.deepEqual(
    s.items.map((i) => `${i.value} ${i.label}`),
    ["96 enrolled", "61 completed"],
  );
  const withMoney = flowStats({ enrolled: 96, completed: 61, attributedRevenue: "£8,140" });
  assert.equal(withMoney.items.at(-1)!.value, "£8,140");
  // ADR 0011: every figure explains where it came from.
  assert.ok(withMoney.items.every((i) => i.title.length > 0));
});

test("status is the flow's own state, in the shared tone vocabulary", () => {
  assert.equal(flowStatus(true).label, "Active");
  assert.equal(flowStatus(true).tone, "ok");
  assert.equal(flowStatus(false).label, "Paused");
  assert.equal(flowStatus(false).tone, "neutral");
});

/* ------------------------------------------------------ lock banner --- */

test("no active enrollments means no lock banner at all", () => {
  assert.equal(lockNotice(0), null);
  assert.equal(lockNotice(-1), null);
});

test("the lock sentence matches the server's append-only rule, not a flat lock", () => {
  const one = lockNotice(1)!;
  assert.equal(one.lead, "1 contact is mid-flow.");
  const many = lockNotice(1200)!;
  assert.equal(many.lead, "1,200 contacts are mid-flow.");
  assert.match(many.rest, /add steps at the end/);
  // The server said "locked" but the count query hasn't landed: warn without
  // inventing a number.
  assert.equal(lockNotice(null)!.lead, "Contacts are mid-flow.");
  // The server PERMITS appends while active — the UI must not claim otherwise.
  assert.doesNotMatch(many.rest, /Pause the flow to edit/);
});

/* ---------------------------------------------------------- trigger --- */

const segTrigger: AutomationTrigger = { type: "segment", segmentId: 12 };

test("a segment trigger names the segment rather than its row id", () => {
  assert.equal(triggerHeadline(segTrigger, "At-risk VIPs"), "Enters “At-risk VIPs”");
  assert.equal(triggerKindLabel(segTrigger), "segment entry");
});

test("a segment that no longer exists is said out loud, never rendered as a blank", () => {
  assert.equal(triggerHeadline(segTrigger, null), "Enters a segment that no longer exists");
});

test("every trigger kind has a headline and a cadence", () => {
  const all: AutomationTrigger[] = [
    { type: "segment", criteria: { match: "all", conditions: [] } },
    { type: "event", event: "lifecycle_change", toStage: "At-Risk" },
    { type: "event", event: "tag_added", tag: "vip" },
    { type: "event", event: "store_event", storeEvent: "order.paid" },
    { type: "event", event: "reorder_due" },
    { type: "date", date: "first_order_anniversary", daysBefore: 7 },
    { type: "date", date: "first_order_anniversary" },
    { type: "manual" },
  ];
  for (const t of all) {
    assert.ok(triggerHeadline(t).length > 0, JSON.stringify(t));
    assert.ok(triggerCadence(t).length > 0, JSON.stringify(t));
  }
  assert.equal(triggerHeadline(all[1]), "Becomes At-Risk");
  assert.equal(triggerHeadline(all[3]), "Store event “order.paid”");
  assert.equal(triggerHeadline(all[5]), "7 days before the first-order anniversary");
  assert.equal(triggerHeadline(all[7]), "Added by hand");
});

test("the trigger sub-line drops the enrolled count when nothing has enrolled", () => {
  assert.equal(triggerSubline(segTrigger, 0), "re-evaluated each run · nobody enrolled yet");
  assert.equal(triggerSubline(segTrigger, 96), "re-evaluated each run · 96 enrolled all-time");
});

/* --------------------------------------------------------- counters --- */

test("a node with nothing to report shows nothing", () => {
  assert.deepEqual(nodeCounters({ kind: "send_message", counts: counts(), approvalFirst: false }), []);
});

test("approval counters lead with what needs a person, and only on approval-first flows", () => {
  const c = counts({ drafted: 94, sent: 89, pendingApproval: 2, approved: 89, rejected: 3, medianApprovalSeconds: 4 * 3600 });
  const approval = nodeCounters({ kind: "send_message", counts: c, approvalFirst: true });
  assert.deepEqual(
    approval.map((x) => `${x.value} ${x.label}`),
    ["2 waiting", "94 drafted", "89 approved", "3 skipped by hand", "4h median wait", "89 sent"],
  );
  const auto = nodeCounters({ kind: "send_message", counts: c, approvalFirst: false });
  assert.deepEqual(
    auto.map((x) => `${x.value} ${x.label}`),
    ["2 waiting", "89 sent"],
  );
});

test("open and click rates are suppressed when the send predates tracking", () => {
  const untracked = nodeCounters({ kind: "send_message", counts: counts({ sent: 89 }), approvalFirst: false });
  assert.deepEqual(untracked.map((x) => x.label), ["sent"]);
  const tracked = nodeCounters({
    kind: "send_message",
    counts: counts({ sent: 89, opened: 52, clicked: 21 }),
    approvalFirst: false,
  });
  assert.deepEqual(
    tracked.map((x) => `${x.value} ${x.label}`),
    ["89 sent", "58% opened", "24% clicked"],
  );
  // The over-attribution caveat rides the tooltip, not a separate line of chrome.
  assert.match(tracked.find((x) => x.key === "opened")!.title, /Apple Mail/);
});

test("a completed action is labelled by what the step actually does", () => {
  const c = counts({ sent: 46 });
  assert.equal(nodeCounters({ kind: "create_task", counts: c, approvalFirst: false })[0].label, "tasks created");
  assert.equal(nodeCounters({ kind: "add_tag", counts: c, approvalFirst: false })[0].label, "tags applied");
  // A wait step writes no action row, so its sent count is never a number to print.
  assert.deepEqual(nodeCounters({ kind: "wait", counts: c, approvalFirst: false }), []);
});

test("failures and skips are tonally separate, and 'here now' comes last", () => {
  const out = nodeCounters({
    kind: "send_message",
    counts: counts({ sent: 10, failed: 2, skipped: 3, waitingHere: 12 }),
    approvalFirst: false,
  });
  assert.deepEqual(out.map((x) => x.label), ["sent", "failed", "auto-skipped", "here now"]);
  // The two kinds of "not sent" are named apart: a person's Skip vs the engine's.
  const byHand = nodeCounters({ kind: "send_message", counts: counts({ rejected: 3 }), approvalFirst: true });
  assert.equal(byHand[0].label, "skipped by hand");
  assert.equal(out.find((x) => x.label === "failed")!.tone, "risk");
  assert.equal(out.find((x) => x.label === "here now")!.tone, "info");
});

test("waits round to a unit a node card can hold", () => {
  assert.equal(formatWait(null), null);
  assert.equal(formatWait(-5), null);
  assert.equal(formatWait(45), "45s");
  assert.equal(formatWait(600), "10m");
  assert.equal(formatWait(4 * 3600), "4h");
  assert.equal(formatWait(5 * 86400), "5d");
});

test("a rate with no denominator is null rather than zero", () => {
  assert.equal(ratePct(0, 0), null);
  assert.equal(ratePct(52, 89), 58);
});

/* ----------------------------------------------------- branch footer --- */

test("a condition shows its routes and refuses to invent a split", () => {
  const f = branchFooter({ kind: "condition", counts: counts(), yesTarget: "Add tag", noTarget: null });
  assert.equal(f.yes.label, "Yes → Add tag");
  assert.equal(f.no.label, "No → ends the flow");
  assert.equal(f.yes.value, null);
  assert.equal(f.no.value, null);
  assert.match(f.note, /no per-branch counts/);
  assert.equal(f.shortNote, "per-branch counts aren't recorded");
});

test("an A/B split has real per-branch counts, because the engine records them", () => {
  const f = branchFooter({
    kind: "split",
    counts: counts({ branchA: 31, branchB: 46 }),
    yesTarget: "Send message",
    noTarget: "Create task",
  });
  assert.equal(f.yes.value, "31");
  assert.equal(f.no.value, "46");
  assert.match(f.note, /at random/);
  assert.equal(f.shortNote, null, "real counts need no apology");
  // A branch that has rolled only one way still prints the zero — that zero is
  // a measurement, not an absence.
  const oneSided = branchFooter({ kind: "split", counts: counts({ branchA: 12 }), yesTarget: "Wait", noTarget: "Wait" });
  assert.equal(oneSided.no.value, "0");
});

/* -------------------------------------------------------- inspector --- */

test("an untouched flow gets one honest empty line, not four zeros", () => {
  const r = inFlowRows({ waiting: 0, awaitingApproval: 0, completed: 0, goalMet: 0, conversionRate: null, hasGoal: true });
  assert.deepEqual(r.rows, []);
  assert.match(r.empty!, /Nobody is in this flow/);
});

test("conversion carries its rate as a hint, and says when no goal is set", () => {
  const withGoal = inFlowRows({ waiting: 12, awaitingApproval: 2, completed: 61, goalMet: 31, conversionRate: 31 / 96, hasGoal: true });
  assert.equal(withGoal.empty, null);
  assert.deepEqual(withGoal.rows.map((r) => r.label), ["Waiting at a step", "Awaiting approval", "Completed", "Converted"]);
  assert.equal(withGoal.rows[3].value, "31");
  assert.match(withGoal.rows[3].hint!, /32%/);
  const noGoal = inFlowRows({ waiting: 12, awaitingApproval: 0, completed: 0, goalMet: 0, conversionRate: null, hasGoal: false });
  assert.equal(noGoal.rows[3].value, "No goal set");
});

/* ---------------------------------------------------- draft preview --- */

test("a queued draft is stripped of HTML and cut on a word boundary", () => {
  const html = "<p>Hi James &mdash; it&#39;s been a while since your last barrier-cream order, and we wondered whether you wanted the same again.</p>";
  const out = approvalPreview(html);
  assert.ok(!out.includes("<"));
  assert.ok(out.length <= 91, out);
  assert.ok(out.endsWith("…"));
  assert.doesNotMatch(out, / …$/);
  assert.match(out, /^Hi James/);
});

test("a short body is shown whole, and an empty one says so", () => {
  assert.equal(approvalPreview("<p>Back in stock.</p>"), "Back in stock.");
  assert.equal(approvalPreview(""), "No message body.");
  assert.equal(approvalPreview(null), "No message body.");
  assert.equal(approvalPreview("<p><br></p>"), "No message body.");
  assert.equal(approvalPreview("<style>p{color:red}</style><p>Hello</p>"), "Hello");
});
