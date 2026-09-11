import test from "node:test";
import assert from "node:assert/strict";
import { contactsAnswer, type ContactsAnswerInput } from "./contacts-copy";

const base: ContactsAnswerInput = {
  total: 2_847,
  shown: 2_847,
  activeFilters: [],
  reorderDue: 411,
  reorderOverdue: 168,
  atRiskVip: 7,
  reorderStake: "£41.2k",
  atRiskStake: "£31.4k",
};

test("the unfiltered book leads with its size and the two queues inside it", () => {
  const a = contactsAnswer(base);
  assert.equal(a.empty, false);
  assert.equal(a.leadStrong, "2,847 contacts.");
  assert.equal(
    a.leadRest,
    "411 are in a reorder window — 168 of them already overdue and 7 VIP accounts have gone quiet. Both are one click away below.",
  );
  assert.equal(a.support, "Spend is ex-VAT — the reorder queue is worth £41.2k of past spend; the at-risk VIPs £31.4k.");
});

test("an empty queue is omitted, never reported as a zero", () => {
  const a = contactsAnswer({ ...base, atRiskVip: 0, atRiskStake: null });
  assert.equal(a.leadRest, "411 are in a reorder window — 168 of them already overdue. It is one click away below.");
  assert.doesNotMatch(a.leadRest, /VIP/);
  assert.equal(a.support, "Spend is ex-VAT — the reorder queue is worth £41.2k of past spend.");
});

test("both queues empty is a verdict, not a pair of zeros", () => {
  const a = contactsAnswer({ ...base, reorderDue: 0, reorderOverdue: 0, atRiskVip: 0 });
  assert.equal(a.leadStrong, "2,847 contacts.");
  assert.equal(a.leadRest, "Nothing is in a reorder window and no VIP has gone quiet — the book is calm.");
  // No stake to quote, so the support line falls back to the basis of the numbers.
  assert.equal(a.support, "Spend is ex-VAT, and reorder timing comes from each contact's own cycle.");
});

test("a queue that is entirely late says so as a whole rather than restating its own count", () => {
  const a = contactsAnswer({ ...base, reorderDue: 3, reorderOverdue: 3 });
  assert.match(a.leadRest, /3 are in a reorder window — all of them already overdue/);
});

test("singulars are grammatical", () => {
  const a = contactsAnswer({ ...base, total: 1, shown: 1, reorderDue: 1, reorderOverdue: 0, atRiskVip: 1 });
  assert.equal(a.leadStrong, "1 contact.");
  assert.match(a.leadRest, /^1 is in a reorder window and 1 VIP account has gone quiet\./);
});

test("a filtered view compares the slice to the book and drops the queue clauses", () => {
  const a = contactsAnswer({ ...base, shown: 411, activeFilters: ["due to reorder"] });
  assert.equal(a.leadStrong, "411 of 2,847 contacts.");
  assert.equal(a.leadRest, "Filtered by due to reorder.");
  assert.doesNotMatch(a.leadRest, /one click away/);
  assert.equal(a.support, "Spend is ex-VAT. Clearing the filters returns the whole book.");
});

test("several filters are listed in reading order", () => {
  const a = contactsAnswer({
    ...base,
    shown: 12,
    activeFilters: ["a search", "lifecycle At-Risk", "the VIP band"],
  });
  assert.equal(a.leadRest, "Filtered by a search, lifecycle At-Risk and the VIP band.");
});

test("a filter that matches nothing says what to do about it", () => {
  const a = contactsAnswer({ ...base, shown: 0, activeFilters: ["lifecycle Churned"] });
  assert.equal(a.leadStrong, "0 of 2,847 contacts.");
  assert.match(a.leadRest, /Nothing matches lifecycle Churned/);
  assert.match(a.leadRest, /clear them to see the whole book/);
});

test("an unsynced store is unstarted, not a book of zero", () => {
  const a = contactsAnswer({
    total: 0,
    shown: 0,
    activeFilters: [],
    reorderDue: 0,
    reorderOverdue: 0,
    atRiskVip: 0,
    reorderStake: null,
    atRiskStake: null,
  });
  assert.equal(a.empty, true);
  assert.equal(a.leadStrong, "No contacts yet.");
  assert.match(a.leadRest, /Sync your store from Connections/);
  assert.equal(a.support, null);
});

test("a stake is quoted only when the caller has one", () => {
  const a = contactsAnswer({ ...base, reorderStake: null, atRiskStake: null });
  assert.equal(a.support, "Spend is ex-VAT, and reorder timing comes from each contact's own cycle.");
});
