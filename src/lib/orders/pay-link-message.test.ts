import { test } from "node:test";
import assert from "node:assert/strict";
import { foreignLinks, isPayableStatus, payLinkBody, payLinkSubject } from "./pay-link-message";

/**
 * The pay-link message is the one piece of CRM-authored text a paying customer
 * reads, so the invariants worth pinning are the ones that would embarrass or
 * mislead: the link must always survive, and we must never claim an amount the
 * payment page might not charge.
 */

const base = { orderId: 4821, payUrl: "https://shop.example.com/checkout/order-pay/4821/?key=wc_abc" };

test("both channels carry the pay-link verbatim", () => {
  for (const channel of ["email", "sms"] as const) {
    const body = payLinkBody({ ...base, customerName: "Marko Tiosavljevic" }, channel);
    assert.ok(body.includes(base.payUrl), `${channel} body must contain the link`);
  }
});

test("no amount is quoted — the payment page is the authority on what's owed", () => {
  // The CRM total is an estimate (the store adds shipping tax and applies
  // coupons at creation). A figure in the message that disagrees with the pay
  // page is worse than no figure at all.
  const email = payLinkBody({ ...base, customerName: "Marko" }, "email");
  const sms = payLinkBody({ ...base }, "sms");
  for (const body of [email, sms]) {
    assert.doesNotMatch(body, /[£$€]\s*\d/, "must not state a price");
  }
});

test("greets by first name, and never with an email address", () => {
  assert.match(payLinkBody({ ...base, customerName: "Marko Tiosavljevic" }, "email"), /^Hi Marko,/);
  // customerName falls back to the email in some views — greeting someone as
  // "Hi marko@example.com" is the tell of an unattended system.
  assert.match(payLinkBody({ ...base, customerName: "marko@example.com" }, "email"), /^Hi there,/);
  assert.match(payLinkBody({ ...base, customerName: null }, "email"), /^Hi there,/);
});

test("sign-off degrades cleanly when no brand name is set", () => {
  const branded = payLinkBody({ ...base, brandName: "Roveki CRM" }, "email");
  assert.ok(branded.endsWith("Thanks,\nRoveki CRM"));
  const plain = payLinkBody({ ...base, brandName: "   " }, "email");
  assert.ok(plain.endsWith("Thanks,"), "no dangling blank line where the brand would go");
});

test("the SMS stays a single line", () => {
  const sms = payLinkBody({ ...base, brandName: "Roveki CRM", customerName: "Marko" }, "sms");
  assert.ok(!sms.includes("\n"), "line breaks waste the SMS preview and the segment");
  assert.ok(sms.length < 160, `kept to one segment where possible (was ${sms.length})`);
});

test("the subject names the order the customer will see", () => {
  assert.equal(payLinkSubject(base), "Your order #4821 — payment link");
});

test("foreignLinks rejects a redirector that merely CONTAINS the pay-link", () => {
  // The whole point: `body.includes(payUrl)` passes this, because the wrapper
  // carries the real link in its query string — while the customer lands on
  // evil.test.
  const wrapped = `Pay here: https://evil.test/r?u=${base.payUrl}`;
  assert.deepEqual(foreignLinks(wrapped, base.payUrl), [`https://evil.test/r?u=${base.payUrl}`]);
});

test("foreignLinks accepts the store's own links and flags anything else", () => {
  const ok = payLinkBody({ ...base, brandName: "Roveki CRM" }, "email");
  assert.deepEqual(foreignLinks(ok, base.payUrl), [], "the message we generate must always pass");
  // Same host, different page is fine — it's still the store.
  assert.deepEqual(foreignLinks(`See https://shop.example.com/terms and ${base.payUrl}`, base.payUrl), []);
  assert.deepEqual(foreignLinks(`${base.payUrl} and https://bit.ly/x`, base.payUrl), ["https://bit.ly/x"]);
  // A lookalike host is a different origin, however similar it reads.
  assert.deepEqual(foreignLinks(`https://shop.example.com.evil.test/p ${base.payUrl}`, base.payUrl), [
    "https://shop.example.com.evil.test/p",
  ]);
});

test("foreignLinks fails closed when the stored link is unusable", () => {
  assert.equal(foreignLinks("anything", "not-a-url").length, 1, "refuse rather than skip the check");
});

test("isPayableStatus matches what WooCommerce will actually accept payment for", () => {
  assert.equal(isPayableStatus("pending"), true);
  assert.equal(isPayableStatus("wc-pending"), true); // some surfaces keep the prefix
  assert.equal(isPayableStatus("failed"), true, "a failed payment can be retried on the same link");
  // needs_payment() is false for these — the pay page refuses, so the link is a
  // dead end for the customer.
  for (const s of ["processing", "completed", "on-hold", "cancelled", "refunded", "", null]) {
    assert.equal(isPayableStatus(s), false, `${s} must not be treated as payable`);
  }
});
