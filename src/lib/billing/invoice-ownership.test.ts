import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { mayActOnDeal } from "@/lib/crm/deal-access";
import { mayActOnInvoice } from "./invoices";

/**
 * AN INVOICE BELONGS TO A DEAL, AND THE TWO MUST NOT DISAGREE ABOUT WHO OWNS IT.
 *
 * The deals routes have guarded per-deal ownership for a long time, inline, with
 * a comment explaining why. Invoices — the customer-facing, financial,
 * hard-to-undo half — inherited none of it, and the reason is the shape of the
 * fix rather than anyone's oversight: a rule copied into three routes is a rule
 * the fourth route will not have.
 *
 *   v0.5.241  void + send: no ownership check at all. Any sales account could
 *             count upwards through invoice ids and reverse revenue on a
 *             colleague's deal, or email an unapproved invoice to a customer.
 *   this one  refresh: the same shape, RETURNING the whole invoice — so the same
 *             id-walk, in read form, across every amount and billing email in
 *             the system. It is the only route that hands back an arbitrary
 *             invoice by id; there is no GET on the collection.
 *   this one  POST /api/invoices: takes `dealId` from the BODY and never checked
 *             it, so an invoice (and, with Stripe on, a real Stripe draft
 *             against a real customer) could be raised on someone else's deal.
 *
 * So the rule now has one definition, and this test walks the routes rather than
 * trusting that the next one will remember.
 */

const INVOICE_ROUTES = join(process.cwd(), "src/app/api/invoices");

function routeFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) routeFiles(full, out);
    else if (entry === "route.ts") out.push(full);
  }
  return out;
}

test("every invoice route checks ownership, not just a role", () => {
  const files = routeFiles(INVOICE_ROUTES);
  // Four routes exist today: create, void, send, refresh. A scan that finds
  // nothing passes while checking nothing.
  assert.ok(files.length >= 4, `expected the invoice routes, found ${files.length}`);

  const offenders = files
    .filter((f) => {
      const src = readFileSync(f, "utf8").replace(/^\s*\/\/.*$/gm, "");
      // A role gate alone is what every one of these had while being wide open.
      const hasOwnership = /mayActOnInvoice\s*\(|mayActOnDeal\s*\(/.test(src);
      return !hasOwnership;
    })
    .map((f) => f.replace(`${process.cwd()}/src/app/api/invoices/`, ""));

  assert.deepEqual(
    offenders,
    [],
    "invoice routes with only a role check — any sales account can walk ids into these:\n  " + offenders.join("\n  "),
  );
});

test("the rule has ONE definition — invoices defer to the deal rule", () => {
  // Three inline copies is how this happened. If mayActOnInvoice ever grows its
  // own second copy of the owner/creator test, the two can drift apart and the
  // invoice guard will quietly disagree with the deal guard about the same deal.
  const src = readFileSync(join(process.cwd(), "src/lib/billing/invoices.ts"), "utf8").replace(/^\s*\/\/.*$/gm, "");
  const fn = src.slice(src.indexOf("export function mayActOnInvoice"), src.indexOf("loadInvoiceForAccess"));
  assert.match(fn, /mayActOnDeal\(/, "must delegate rather than restate");
  assert.ok(
    !/deal\.ownerId === user\.id/.test(fn),
    "the owner/creator test is restated here — that is the second copy this test exists to prevent",
  );
});

/* ------------------------------------------------------------------ */
/* The rule itself                                                     */
/* ------------------------------------------------------------------ */

const admin = { id: 1, role: "admin" };
const manager = { id: 2, role: "manager" };
const rep = { id: 3, role: "sales" };
const otherRep = { id: 4, role: "sales" };

test("admins and managers may act on anything", () => {
  assert.equal(mayActOnDeal(admin, { ownerId: 99, createdBy: 99 }), true);
  assert.equal(mayActOnDeal(manager, { ownerId: 99, createdBy: 99 }), true);
});

test("a rep may act on a deal they own or created, and nobody else's", () => {
  assert.equal(mayActOnDeal(rep, { ownerId: rep.id, createdBy: 99 }), true, "owner");
  assert.equal(mayActOnDeal(rep, { ownerId: 99, createdBy: rep.id }), true, "creator");
  assert.equal(mayActOnDeal(otherRep, { ownerId: rep.id, createdBy: rep.id }), false, "somebody else's");
});

test("ABSENCE IS NOT PERMISSION: a missing deal refuses a rep", () => {
  // The failure mode that runs through this whole codebase — a null read as the
  // most permissive answer available. A deleted or mistyped deal id must not
  // become an unowned deal that anyone may bill against.
  assert.equal(mayActOnDeal(rep, null), false);
  // …but it still cannot lock out an admin, who may act on anything.
  assert.equal(mayActOnDeal(admin, null), true);
});

test("an invoice you raised stays yours even when the deal moves to someone else", () => {
  // Reassigning a deal must not strand the invoices already raised on it.
  assert.equal(
    mayActOnInvoice(rep, { createdBy: rep.id }, { ownerId: otherRep.id, createdBy: otherRep.id }),
    true,
  );
});

test("an invoice on YOUR deal is yours to act on, whoever raised it", () => {
  assert.equal(mayActOnInvoice(rep, { createdBy: otherRep.id }, { ownerId: rep.id, createdBy: 99 }), true);
});

test("THE ID-WALK: someone else's invoice on someone else's deal is refused", () => {
  assert.equal(
    mayActOnInvoice(otherRep, { createdBy: rep.id }, { ownerId: rep.id, createdBy: rep.id }),
    false,
  );
  // And an invoice with no deal and no recorded creator is not a free-for-all.
  assert.equal(mayActOnInvoice(otherRep, { createdBy: null }, null), false);
});

/* ------------------------------------------------------------------ */
/* Every deal-derived route, not just the invoice ones                 */
/* ------------------------------------------------------------------ */

test("EVERY route under /api/deals/[id] checks ownership, not just a role", () => {
  // The invoice routes were fixed one at a time — void, then send, then refresh,
  // then create — because each was found by hand. `/api/deals/[id]/payment-link`
  // was never in that list and had the same hole, on the route that raises a
  // REAL payment link with an amount and a billing email from the body.
  //
  // So the rule is enforced by walking the directory instead of by remembering.
  const DEALS = join(process.cwd(), "src/app/api/deals");
  const files = routeFiles(DEALS).filter((f) => f.includes("[id]"));
  // Two today: [id]/route.ts and [id]/payment-link/route.ts. Set at the real
  // count so a walk that stops finding them fails instead of passing vacuously.
  assert.ok(files.length >= 2, `expected the per-deal routes (2 today), found ${files.length}`);

  const offenders = files
    .filter((f) => {
      const src = readFileSync(f, "utf8").replace(/^\s*\/\/.*$/gm, "");
      // A CALL, not a mention — an import left behind by a deleted check would
      // otherwise keep this green (the mistake made in the LIKE guard today).
      return !/mayActOnDeal\s*\(|canSeeDeal\s*\(|assertDealAccess\s*\(/.test(src);
    })
    .map((f) => f.replace(`${process.cwd()}/src/app/api/deals/`, ""));

  assert.deepEqual(
    offenders,
    [],
    "deal routes with only a role check — any sales seat can walk ids into these:\n  " + offenders.join("\n  "),
  );
});
