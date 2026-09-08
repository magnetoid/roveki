import { test } from "node:test";
import assert from "node:assert/strict";
import { mayActOnInvoice } from "./invoices";

/**
 * Who may void or send an invoice.
 *
 * Both routes used to take a role and an id straight from the URL and act, with
 * no ownership check at all — so any sales account could count upwards through
 * invoice ids and void a colleague's invoice (reversing revenue on a deal that
 * wasn't theirs) or email an unapproved one to a customer. The send is the worse
 * half: an email that has left the building cannot be recalled.
 *
 * The deals route had guarded exactly this, for the same role set, with a
 * comment explaining why one rep must not tamper with another's records. The
 * invoices raised FROM those deals — the customer-facing, financial,
 * hard-to-undo half — never got the equivalent. This mirrors it.
 */

const REP = { id: 7, role: "sales" };
const OTHER_REP = { id: 8, role: "sales" };
const MANAGER = { id: 2, role: "manager" };
const ADMIN = { id: 1, role: "admin" };

const raisedBy = (userId: number | null) => ({ createdBy: userId });
const dealOf = (ownerId: number | null, createdBy: number | null = null) => ({ ownerId, createdBy });

test("REGRESSION: a rep cannot act on an invoice that is nothing to do with them", () => {
  // The id-walk. Invoice raised by someone else, on someone else's deal.
  assert.equal(mayActOnInvoice(REP, raisedBy(OTHER_REP.id), dealOf(OTHER_REP.id)), false);
  // …and with no deal attached at all, which is the ad-hoc billing case.
  assert.equal(mayActOnInvoice(REP, raisedBy(OTHER_REP.id), null), false);
});

test("the rep who raised it may act on it", () => {
  assert.equal(mayActOnInvoice(REP, raisedBy(REP.id), null), true);
  assert.equal(mayActOnInvoice(REP, raisedBy(REP.id), dealOf(OTHER_REP.id)), true);
});

test("the rep running the deal may act on invoices raised on it by others", () => {
  // Someone else drafted the invoice, but this rep owns the deal — they are the
  // one dealing with that customer, so sending it is their call.
  assert.equal(mayActOnInvoice(REP, raisedBy(OTHER_REP.id), dealOf(REP.id)), true);
  // Same if they created the deal rather than owning it, matching the deal guard.
  assert.equal(mayActOnInvoice(REP, raisedBy(OTHER_REP.id), dealOf(null, REP.id)), true);
});

test("admins and managers may act on anything, as everywhere else", () => {
  for (const u of [ADMIN, MANAGER]) {
    assert.equal(mayActOnInvoice(u, raisedBy(OTHER_REP.id), dealOf(OTHER_REP.id)), true);
    assert.equal(mayActOnInvoice(u, raisedBy(null), null), true);
  }
});

test("an unattributed invoice is not everyone's to send", () => {
  // createdBy is nullable — a legacy row, or one raised by a deleted user. A
  // null must not match a null-ish comparison and hand it to every rep.
  assert.equal(mayActOnInvoice(REP, raisedBy(null), null), false);
  assert.equal(mayActOnInvoice(REP, raisedBy(null), dealOf(null, null)), false);
});

test("a support or crm account is refused even when ids coincide", () => {
  // These roles don't reach the route (it is salesUp) — but the rule must not
  // rely on the route for that, since a future caller could be gated differently.
  for (const role of ["support", "crm"]) {
    assert.equal(mayActOnInvoice({ id: 7, role }, raisedBy(OTHER_REP.id), dealOf(OTHER_REP.id)), false);
  }
  // An id match still grants it — the rule is about ownership, not role alone.
  assert.equal(mayActOnInvoice({ id: 7, role: "support" }, raisedBy(7), null), true);
});
