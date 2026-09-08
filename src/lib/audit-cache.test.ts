import { test } from "node:test";
import assert from "node:assert/strict";
import { isMutation } from "@/lib/audit";

/**
 * Reading something must never invalidate a cache.
 *
 * This gate used to be on the audited ENTITY alone, and the contact 360 audits
 * `customer.view` on every page view — so opening a contact wiped company
 * insights for the whole store and, with Redis configured, blocked the render on
 * a SCAN of the entire cache keyspace first. On a slow or rate-limited Redis
 * that presented as the page simply never loading.
 *
 * The rule is about the VERB, not the entity, so these tests pin the verbs.
 */

test("viewing, listing and exporting are reads", () => {
  for (const action of [
    "customer.view",
    "company.view",
    "data.export",
    "contacts.list",
    "orders.search",
    "report.download",
    "invoice.print",
  ]) {
    assert.equal(isMutation(action), false, `${action} must not bust a cache`);
  }
});

test("creating, updating and deleting are mutations", () => {
  for (const action of [
    "note.create",
    "deal.update",
    "task.delete",
    "customer.merge",
    "order_draft.create",
    "cache.clear",
  ]) {
    assert.equal(isMutation(action), true, `${action} changes data and must bust`);
  }
});

test("an unrecognised verb is treated as a mutation", () => {
  // Fail SAFE: a stale cache is a correctness bug, a needless bust is only a
  // little wasted work. An action we don't recognise gets the cautious answer.
  assert.equal(isMutation("widget.frobnicate"), true);
  assert.equal(isMutation("somethingWithNoDot"), true);
});

test("only the final segment decides", () => {
  // "customer.view" and "view.customer" must not be confused: the verb is last.
  assert.equal(isMutation("view.customer"), true, "an entity named 'view' is not a read");
  assert.equal(isMutation("settings.export"), false);
});
