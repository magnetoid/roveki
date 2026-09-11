import test from "node:test";
import assert from "node:assert/strict";
import { contactBrief, quarterCaption, type ContactBriefInput } from "./contact-brief";

const base: ContactBriefInput = {
  name: "Aurora Skin Clinic",
  ordersCount: 31,
  reorderStatus: "not_yet",
  daysUntilDue: 12,
  cycleDays: 41,
  recencyDays: 29,
  predictedNextLabel: "14 Sep 2026",
  overdueProduct: null,
  healthStatus: "Healthy",
  lifecycleStage: "Active",
  issueCount: 0,
  complaintCount: 0,
  hasOwner: true,
};

test("an overdue product leads with the call and the cycle behind it", () => {
  const b = contactBrief({
    ...base,
    reorderStatus: "overdue",
    daysUntilDue: -21,
    overdueProduct: { name: "Barrier Cream 500ml", daysLate: 24, viewsLastWeek: 2 },
  });
  assert.equal(b.eyebrow, "Next best action");
  assert.equal(b.lead, "Call about the Barrier Cream 500ml reorder.");
  assert.equal(b.rest, "24 days past a 41-day cycle and they viewed the product page twice in the last week.");
});

test("the web-view clause is omitted when nothing was viewed", () => {
  const b = contactBrief({
    ...base,
    reorderStatus: "overdue",
    daysUntilDue: -21,
    overdueProduct: { name: "Barrier Cream 500ml", daysLate: 24, viewsLastWeek: 0 },
  });
  assert.equal(b.rest, "24 days past a 41-day cycle.");
  assert.doesNotMatch(b.rest, /viewed/);
});

test("an overdue reorder with no per-product row still names the days late", () => {
  const b = contactBrief({ ...base, reorderStatus: "overdue", daysUntilDue: -21 });
  assert.equal(b.lead, "Call about the reorder.");
  assert.equal(b.rest, "21 days past a 41-day cycle.");
});

test("a missing cycle degrades the clause rather than printing a zero", () => {
  const b = contactBrief({ ...base, reorderStatus: "overdue", daysUntilDue: -21, cycleDays: null });
  assert.equal(b.rest, "21 days past due.");
  assert.doesNotMatch(b.rest, /0-day/);
});

test("a slipping VIP is called out by its real health status, never 'Declining'", () => {
  const b = contactBrief({ ...base, healthStatus: "VIP", lifecycleStage: "At-Risk", recencyDays: 62 });
  assert.equal(b.lead, "Call Aurora Skin Clinic — a VIP account is slipping.");
  assert.equal(b.rest, "no order in 62 days, against a 41-day cycle and lifecycle is at-risk.");
  assert.doesNotMatch(`${b.lead} ${b.rest}`, /Declining/);
});

test("a non-VIP that has gone quiet gets the quieter sentence", () => {
  const b = contactBrief({ ...base, lifecycleStage: "Lapsed", recencyDays: 190 });
  assert.equal(b.lead, "Aurora Skin Clinic has gone quiet.");
  assert.match(b.rest, /no order in 190 days/);
});

test("repeated complaints outrank a missing owner", () => {
  const b = contactBrief({ ...base, complaintCount: 3, issueCount: 1, hasOwner: false });
  assert.equal(b.lead, "Recover the relationship before selling again.");
  assert.equal(b.rest, "3 logged complaints and 1 refunded or cancelled order in the last six months.");
});

test("an unowned account is told to get an owner", () => {
  const b = contactBrief({ ...base, hasOwner: false });
  assert.equal(b.lead, "Assign an owner.");
  assert.match(b.rest, /nobody manages this account/);
});

test("a reorder that is merely due soon is a nudge, not a call", () => {
  const b = contactBrief({ ...base, reorderStatus: "due_soon", daysUntilDue: 4 });
  assert.equal(b.lead, "A reorder is coming up.");
  assert.equal(b.rest, "due in 4 days, predicted 14 Sep 2026 and on a 41-day cycle.");
});

test("a calm account says so, and does not invent a task", () => {
  const b = contactBrief(base);
  assert.equal(b.lead, "Nothing is overdue — Aurora Skin Clinic is on cycle.");
  assert.equal(b.rest, "next order predicted 14 Sep 2026 and they order about every 41 days.");
});

test("no orders at all is a waiting state, not a verdict", () => {
  const b = contactBrief({
    ...base,
    ordersCount: 0,
    reorderStatus: "unknown",
    daysUntilDue: null,
    cycleDays: null,
    recencyDays: null,
    predictedNextLabel: null,
    lifecycleStage: null,
  });
  assert.equal(b.lead, "No orders yet.");
  assert.match(b.rest, /no cycle to read/);
});

test("an empty contact with no owner is told what to do about that", () => {
  const b = contactBrief({ ...base, ordersCount: 0, hasOwner: false });
  assert.match(b.rest, /nobody owns the account/);
});

test("every branch produces a sentence that ends in a full stop", () => {
  const cases: ContactBriefInput[] = [
    base,
    { ...base, reorderStatus: "overdue", daysUntilDue: -3 },
    { ...base, lifecycleStage: "Churned" },
    { ...base, healthStatus: "VIP", lifecycleStage: "At-Risk" },
    { ...base, complaintCount: 2 },
    { ...base, hasOwner: false },
    { ...base, reorderStatus: "coming_up" },
    { ...base, ordersCount: 0 },
  ];
  for (const c of cases) {
    const b = contactBrief(c);
    assert.match(b.lead, /\.$/, `lead: ${b.lead}`);
    if (b.rest) assert.match(b.rest, /\.$/, `rest: ${b.rest}`);
  }
});

test("nothing known produces a lead with no dangling evidence", () => {
  const b = contactBrief({
    ...base,
    reorderStatus: null,
    daysUntilDue: null,
    cycleDays: null,
    recencyDays: null,
    predictedNextLabel: null,
  });
  assert.equal(b.lead, "Nothing is overdue — Aurora Skin Clinic is on cycle.");
  assert.equal(b.rest, "");
});

/* ------------------------------------------------- spend-by-quarter caption --- */

const q = (label: string, total: number, inProgress = false, elapsedShare = 1) => ({
  label,
  total,
  inProgress,
  elapsedShare,
});

test("a finished quarter is compared straight", () => {
  assert.equal(
    quarterCaption([q("Q1 25", 1000), q("Q2 25", 800)]),
    "Q2 25 was 20% below Q1 25.",
  );
});

test("the in-progress quarter is pro-rated, and the caption says so", () => {
  // Half a quarter in, at 40% of the prior quarter's total, is tracking 20% BELOW
  // — not the 60% collapse a raw comparison would announce.
  assert.equal(
    quarterCaption([q("Q2 25", 1000), q("Q3 25", 400, true, 0.5)]),
    "Q3 25 is tracking 20% below Q2 25, on 50% of the quarter elapsed.",
  );
});

test("a move inside the flat band is not called a trend", () => {
  assert.equal(quarterCaption([q("Q1 25", 1000), q("Q2 25", 1020)]), "Q2 25 came in level with Q1 25.");
});

test("one quarter, or no prior spend, has nothing honest to say", () => {
  assert.equal(quarterCaption([q("Q3 25", 500)]), null);
  assert.equal(quarterCaption([]), null);
  assert.equal(quarterCaption([q("Q2 25", 0), q("Q3 25", 0, true, 0.5)]), null);
});

test("a quarter with no orders before a quarter with some is stated, not divided by zero", () => {
  assert.equal(quarterCaption([q("Q2 25", 0), q("Q3 25", 900)]), "Nothing was bought in Q2 25.");
});
