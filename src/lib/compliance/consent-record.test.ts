import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * A CONSENT RECORD THAT OVERSTATES ITS EVIDENCE IS WORSE THAN NONE.
 *
 * For most contacts here the original opt-in was collected in Omnisend or at the
 * point of order, and only the current state was ever mirrored into this app. A
 * document that lists a subscribed status, an opt-out date and a tidy timeline —
 * while saying nothing about that — reads as proof of consent the business does
 * not hold. If it were ever handed to a regulator or quoted in a reply to a
 * complaint, it would be a false assurance produced by us.
 *
 * So the tests that matter most here are the ones asserting what the record
 * REFUSES to claim: `originalOptIn` stays null unless there is an actual ticked
 * box behind it, and `gaps` always names the limitation.
 *
 * The rest pin the history — in particular that a LIFTED opt-out still appears,
 * which is the case most easily lost, because removing a tag deletes the row and
 * leaves the audit entry as the only trace.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let lib: typeof import("./consent-record");

const KEY = "clinic@example.com";

before(async () => {
  ({ pg } = await installTestDb());
  lib = await import("./consent-record");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await pg.query(`INSERT INTO customer_metrics (customer_key, email) VALUES ($1, $1)`, [KEY]);
  // landing_submissions.page_id is NOT NULL — the consent record is always tied
  // to the page whose wording was shown.
  await pg.query(
    `INSERT INTO landing_pages (id, name, slug, created_by) VALUES (1, 'Spring offer', 'spring', 1)`,
  );
});

test("a subscribed contact with no opt-in artefact is NOT presented as having consented", async () => {
  await pg.query(
    `INSERT INTO omnisend_contacts (customer_key, status, email_status, consent_at)
     VALUES ($1, 'subscribed', 'subscribed', now() - interval '200 days')`,
    [KEY],
  );

  const r = await lib.consentRecord(KEY);
  assert.equal(r.currentState.email.allowed, true, "we may email them — that part is true");
  assert.equal(
    r.originalOptIn,
    null,
    "an Omnisend 'subscribed' status is NOT evidence of how or when consent was given",
  );
  assert.ok(
    r.gaps.some((g) => /No record of an original opt-in/i.test(g)),
    "the record must say outright that it cannot evidence the opt-in",
  );
  assert.ok(
    r.gaps.some((g) => /Omnisend is the system of record/i.test(g)),
    "and must name where the real evidence would live",
  );
});

test("a landing-page tick IS evidence, and the exact wording shown is preserved", async () => {
  await pg.query(
    `INSERT INTO landing_submissions (page_id, email, customer_key, consent_given, consent_text, ip, user_agent, source_url, created_at)
     VALUES (1, $1, $1, true, 'I agree to be contacted about products and offers.',
             '203.0.113.9', 'Mozilla/5.0', 'https://example.com/spring', now() - interval '90 days')`,
    [KEY],
  );

  const r = await lib.consentRecord(KEY);
  assert.ok(r.originalOptIn, "a ticked box with recorded wording is the strongest artefact there is");
  assert.equal(r.originalOptIn!.consentText, "I agree to be contacted about products and offers.");
  assert.equal(r.originalOptIn!.ip, "203.0.113.9");
  assert.equal(r.originalOptIn!.sourceUrl, "https://example.com/spring");
  assert.ok(
    !r.gaps.some((g) => /No record of an original opt-in/i.test(g)),
    "with real evidence the record must stop disclaiming it",
  );
  assert.ok(r.timeline.some((e) => e.kind === "opt_in" && /agreed to/i.test(e.what)));
});

test("an unticked landing form is never mistaken for consent", async () => {
  await pg.query(
    `INSERT INTO landing_submissions (page_id, email, customer_key, consent_given, consent_text, created_at)
     VALUES (1, $1, $1, false, 'I agree to marketing', now())`,
    [KEY],
  );
  const r = await lib.consentRecord(KEY);
  assert.equal(r.originalOptIn, null, "submitting a form without ticking the box is not an opt-in");
  assert.ok(r.timeline.some((e) => /WITHOUT ticking/i.test(e.what)));
});

test("a LIFTED opt-out still appears, though its tag row is long gone", async () => {
  // The hard case. removeTag deletes the row outright, so after an opt-out is
  // lifted customer_tags shows nothing at all — and a record built only from
  // current state would show a contact who had never objected to anything.
  await pg.query(
    `INSERT INTO audit_log (action, entity, entity_id, detail, user_id, created_at) VALUES
       ('consent.opt_out', 'customer', $1, '{"channel":"email","via":"unsubscribe_one_click"}', null, now() - interval '30 days'),
       ('tag.remove', 'customer', $1, '{"tag":"Unsubscribed: email"}', 1, now() - interval '2 days')`,
    [KEY],
  );

  const r = await lib.consentRecord(KEY);
  const lifted = r.timeline.find((e) => /LIFTED/i.test(e.what));
  assert.ok(lifted, "the only surviving trace of a lifted opt-out must be surfaced");
  assert.equal(lifted!.source, "audit_log");
  assert.ok(r.timeline.some((e) => /Opted out/i.test(e.what)), "and the original opt-out alongside it");
  // Newest first, so the current position is read first.
  assert.ok(
    r.timeline.findIndex((e) => /LIFTED/i.test(e.what)) <
      r.timeline.findIndex((e) => /Opted out/i.test(e.what)),
    "ordered newest first",
  );
});

test("current state follows the tags, and says which one is blocking", async () => {
  await pg.query(`INSERT INTO customer_tags (customer_key, tag, created_by) VALUES ($1, 'Do not contact', 4)`, [KEY]);
  const r = await lib.consentRecord(KEY);
  assert.equal(r.currentState.email.allowed, false);
  assert.equal(r.currentState.phoneAndSms.allowed, false, "'Do not contact' is the global stop, calls included");
  assert.match(r.currentState.email.because, /Do not contact/);
});

test("an email unsubscribe stops email but not the phone", async () => {
  await pg.query(
    `INSERT INTO customer_tags (customer_key, tag, created_by) VALUES ($1, 'Unsubscribed: email', null)`,
    [KEY],
  );
  const r = await lib.consentRecord(KEY);
  assert.equal(r.currentState.email.allowed, false);
  assert.equal(r.currentState.phoneAndSms.allowed, true, "an email opt-out must not silence channels they still want");
  const ev = r.timeline.find((e) => /Unsubscribed: email/.test(e.what));
  assert.equal(ev!.who, "system", "a null created_by means the system did it — that is data, not a blank");
});

test("a staff-applied opt-out names the person", async () => {
  await pg.query(
    `INSERT INTO users (id, email, email_normalized, password_hash, role, name)
     VALUES (7, 'jo@x.com', 'jo@x.com', 'x', 'manager', 'Jo Smith')`,
  );
  await pg.query(`INSERT INTO customer_tags (customer_key, tag, created_by) VALUES ($1, 'Do not contact', 7)`, [KEY]);
  const r = await lib.consentRecord(KEY);
  assert.equal(r.timeline.find((e) => /Do not contact/.test(e.what))!.who, "Jo Smith");
});

test("the customer's own words are quoted when they texted STOP", async () => {
  await pg.query(
    `INSERT INTO messages (customer_key, direction, channel, body, created_at)
     VALUES ($1, 'in', 'sms', 'STOP', now())`,
    [KEY],
  );
  const r = await lib.consentRecord(KEY);
  const ev = r.timeline.find((e) => e.source === "messages");
  assert.ok(ev, "an inbound STOP is the best corroboration there is — it is the customer speaking");
  assert.match(ev!.what, /STOP/);
});

test("a chatty message containing the word stop is NOT read as an opt-out", async () => {
  // Same rule as the live consent classifier: only a bare keyword counts.
  await pg.query(
    `INSERT INTO messages (customer_key, direction, channel, body, created_at)
     VALUES ($1, 'in', 'sms', 'please stop by the clinic tomorrow', now())`,
    [KEY],
  );
  const r = await lib.consentRecord(KEY);
  assert.equal(r.timeline.filter((e) => e.source === "messages").length, 0);
});

test("every line can be traced to the table that evidences it", async () => {
  await pg.query(`INSERT INTO customer_tags (customer_key, tag, created_by) VALUES ($1, 'Do not contact', null)`, [KEY]);
  await pg.query(
    `INSERT INTO landing_submissions (page_id, email, customer_key, consent_given, consent_text, created_at)
     VALUES (1, $1, $1, true, 'yes please', now())`,
    [KEY],
  );
  const r = await lib.consentRecord(KEY);
  assert.ok(r.timeline.length >= 2);
  for (const e of r.timeline) {
    assert.ok(e.source, `an untraceable claim: ${e.what}`);
    assert.ok(["customer_tags", "landing_submissions", "audit_log", "email_events", "omnisend_contacts", "push_subscriptions", "messages"].includes(e.source));
  }
});

test("gaps are never empty, even for the best-evidenced contact", async () => {
  await pg.query(
    `INSERT INTO landing_submissions (page_id, email, customer_key, consent_given, consent_text, ip, created_at)
     VALUES (1, $1, $1, true, 'yes', '1.2.3.4', now())`,
    [KEY],
  );
  const r = await lib.consentRecord(KEY);
  assert.ok(r.gaps.length > 0, "there is always something this system cannot show; saying so is the point");
  assert.ok(r.gaps.some((g) => /double opt-in/i.test(g)));
  assert.ok(r.gaps.some((g) => /complaints and bounces/i.test(g)));
});

test("a contact with nothing recorded produces an honest empty record, not a crash", async () => {
  const r = await lib.consentRecord("nobody@example.com");
  assert.equal(r.timeline.length, 0);
  assert.equal(r.originalOptIn, null);
  assert.equal(r.currentState.email.allowed, true, "no opt-out means we may write — but…");
  assert.match(r.currentState.email.because, /no positive opt-in evidence/i, "…the reason must admit the absence");
  assert.ok(r.gaps.some((g) => /no Omnisend record either/i.test(g)));
});

/**
 * A NON-CONSENT TAG IS NOT AN OPT-OUT, AND NEITHER IS RUNNING THIS EXPORT.
 *
 * The audit query has to be broad — a lifted opt-out survives nowhere else — but
 * breadth without discrimination put outright falsehoods in a document written
 * for a regulator. /api/customers/[key]/tags audits tag.add and tag.remove for
 * EVERY tag, and the route that produces this record audits
 * `consent.record_export`, which also begins "consent.".
 */
test("tagging a clinic 'VIP' is not recorded as an opt-out", async () => {
  await pg.query(
    `INSERT INTO audit_log (action, entity, entity_id, detail, user_id, created_at) VALUES
       ('tag.add',    'customer', $1, '{"tag":"VIP"}', 1, now() - interval '5 days'),
       ('tag.remove', 'customer', $1, '{"tag":"VIP"}', 1, now() - interval '1 day')`,
    [KEY],
  );
  const r = await lib.consentRecord(KEY);
  assert.equal(
    r.timeline.filter((e) => e.kind === "opt_out" || e.kind === "opt_in").length,
    0,
    "no opt-out or opt-in ever happened here",
  );
  assert.ok(!r.timeline.some((e) => /LIFTED/i.test(e.what)), "and nothing was 'lifted'");
  assert.ok(r.timeline.some((e) => /Tagged “VIP”/.test(e.what)), "the tag events are still shown, described plainly");
});

test("exporting this record does not appear in the NEXT one as an opt-out", async () => {
  // The route audits consent.record_export against the same contact, so the
  // second download used to contain the first as an opt-out captioned
  // "Landing-page submission recorded".
  await pg.query(
    `INSERT INTO audit_log (action, entity, entity_id, detail, user_id, created_at)
     VALUES ('consent.record_export', 'customer', $1, '{"events":3}', 1, now() - interval '1 hour')`,
    [KEY],
  );
  const r = await lib.consentRecord(KEY);
  assert.equal(r.timeline.filter((e) => e.kind === "opt_out").length, 0);
  assert.ok(
    !r.timeline.some((e) => /Landing-page submission/i.test(e.what)),
    "and it must not be captioned as a landing-page submission that never happened",
  );
  const ev = r.timeline.find((e) => /exported/i.test(e.what));
  assert.ok(ev && ev.kind === "status", "it is shown, honestly, as an access event");
});

test("a real consent tag IS still recorded as an opt-out and a lift", async () => {
  // The narrowing must not cost the case the breadth was for.
  await pg.query(
    `INSERT INTO audit_log (action, entity, entity_id, detail, user_id, created_at) VALUES
       ('tag.add',    'customer', $1, '{"tag":"Unsubscribed: email"}', 1, now() - interval '9 days'),
       ('tag.remove', 'customer', $1, '{"tag":"Unsubscribed: email"}', 1, now() - interval '2 days')`,
    [KEY],
  );
  const r = await lib.consentRecord(KEY);
  assert.ok(r.timeline.some((e) => e.kind === "opt_out" && /Opted out/.test(e.what)));
  const lifted = r.timeline.find((e) => /LIFTED/.test(e.what));
  assert.ok(lifted && lifted.kind === "opt_in", "the lift is still surfaced — it survives nowhere else");
});
