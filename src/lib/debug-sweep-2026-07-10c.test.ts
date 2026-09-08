import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { validateCanvas } from "./automation/graph";
import type { AutomationCanvas } from "./automation/types";

/**
 * Regression tests for the 2026-07-10 bug sweep (third batch):
 *  - GDPR erasure now sweeps communications ingested BEFORE the person was matched
 *    to a contact (customer_key NULL) by their own email/phone, so message bodies,
 *    chat sessions and calls can't survive an audited-as-complete erasure.
 *  - GDPR export discloses the tables erasure deletes (§15 SAR ⇔ §17 parity).
 *  - (2026-07-16 follow-up) …and ROW-level parity: the export also discloses the
 *    pre-contact (customer_key NULL) rows the erasure sweep above matches by
 *    email/phone, plus the alias mapping — adding that sweep to delete alone had
 *    left erasure deleting more than the SAR ever disclosed.
 *  - validateCanvas rejects a stray branch handle on a non-branch node, which would
 *    otherwise compile to END_JUMP and silently truncate the flow.
 *
 * Runs against the REAL migration-backed schema (shared fixture); the seeds below
 * supply the columns the live schema marks NOT NULL, all inert to gdprExport/Delete
 * (which filter only on customer_key / email / phone).
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let gdpr: typeof import("./compliance/gdpr");

before(async () => {
  ({ pg } = await installTestDb());
  gdpr = await import("./compliance/gdpr");
});

beforeEach(async () => {
  await resetTestDb();
});

after(teardownTestDb);

test("gdprDelete erases pre-contact (customer_key NULL) communications by email + phone", async () => {
  const key = "kim@clinic.com"; // normalized contact key (lowercased email)
  await pg.query(`INSERT INTO customer_contact (customer_key, phone) VALUES ($1, '+447700900123')`, [key]);
  // Unmatched inbound email — key NULL, subject's address (mixed case) in from_addr.
  await pg.query(`INSERT INTO messages (customer_key, channel, from_addr, body) VALUES (NULL, 'email', 'Kim@Clinic.com', 'hi')`);
  // Unmatched SMS — key NULL, subject's phone in from_addr.
  await pg.query(`INSERT INTO messages (customer_key, channel, from_addr, body) VALUES (NULL, 'sms', '+447700900123', 'sms')`);
  // Unmatched live-chat session by visitor email (mixed case).
  await pg.query(`INSERT INTO chat_sessions (customer_key, token, visitor_email) VALUES (NULL, 'c1', 'KIM@clinic.com')`);
  // Unmatched call by the subject's number.
  await pg.query(`INSERT INTO calls (customer_key, operator_number, client_number) VALUES (NULL, '0', '+447700900123')`);
  // Another person's unmatched rows MUST survive.
  await pg.query(`INSERT INTO messages (customer_key, channel, from_addr, body) VALUES (NULL, 'email', 'other@x.com', 'keep')`);
  await pg.query(`INSERT INTO calls (customer_key, operator_number, client_number) VALUES (NULL, '0', '+440000000000')`);

  const out = await gdpr.gdprDelete(key);

  assert.equal(out.messages, 2, "email-match + phone-match unmatched messages both erased");
  assert.equal(out.chat_sessions, 1, "unmatched chat session erased by visitor_email");
  assert.equal(out.calls, 1, "unmatched call erased by phone");
  const m = await pg.query<{ n: number }>(`SELECT count(*)::int n FROM messages`);
  assert.equal(m.rows[0].n, 1, "the other person's message is untouched");
  const cl = await pg.query<{ n: number }>(`SELECT count(*)::int n FROM calls`);
  assert.equal(cl.rows[0].n, 1, "the other person's call is untouched");
});

test("gdprExport discloses the tables erasure deletes (SAR ⇔ erasure parity)", async () => {
  const key = "ex@clinic.com";
  await pg.query(
    `INSERT INTO automation_actions (customer_key, automation_id, enrollment_id, step_index, kind, payload)
     VALUES ($1, 1, 1, 0, 'send', '{}'::jsonb)`,
    [key],
  );
  await pg.query(`INSERT INTO chat_sessions (customer_key, token) VALUES ($1, 'c2')`, [key]);
  await pg.query(`INSERT INTO lead_prospects (customer_key, place_id, name) VALUES ($1, 'p1', 'Acme')`, [key]);
  await pg.query(`INSERT INTO push_subscriptions (customer_key, endpoint, p256dh, auth) VALUES ($1, 'e1', 'p', 'a')`, [key]);
  await pg.query(`INSERT INTO omnisend_contacts (customer_key) VALUES ($1)`, [key]);
  await pg.query(`INSERT INTO omnisend_push_state (customer_key, segment_id) VALUES ($1, 1)`, [key]);
  await pg.query(`INSERT INTO segment_members (customer_key, segment_id) VALUES ($1, 1)`, [key]);

  const bundle = await gdpr.gdprExport(key);

  for (const k of ["automationActions", "chatSessions", "leadProspects", "pushSubscriptions", "omnisendContact", "omnisendPushState", "segmentMembers"]) {
    assert.ok(k in bundle, `export bundle must include ${k}`);
    assert.equal((bundle[k] as unknown[]).length, 1, `${k} row disclosed`);
  }
});

test("gdprExport discloses the pre-contact rows erasure sweeps by email/phone (row-level parity)", async () => {
  const key = "rowparity@clinic.com";
  const ph = "+447700900999";
  await pg.query(`INSERT INTO customer_contact (customer_key, phone) VALUES ($1, $2)`, [key, ph]);
  // A normally-matched message.
  await pg.query(`INSERT INTO messages (customer_key, channel, from_addr, body) VALUES ($1, 'email', $1, 'matched')`, [key]);
  // Pre-contact rows (customer_key NULL) that gdprDelete erases by identifier — the
  // SAR must show exactly these. Mixed case proves the lower() match.
  await pg.query(`INSERT INTO messages (customer_key, channel, from_addr, body) VALUES (NULL, 'email', 'RowParity@Clinic.com', 'by-email')`);
  await pg.query(`INSERT INTO messages (customer_key, channel, from_addr, body) VALUES (NULL, 'sms', $1, 'by-phone')`, [ph]);
  await pg.query(`INSERT INTO chat_sessions (customer_key, token, visitor_email) VALUES (NULL, 'c3', 'ROWPARITY@clinic.com')`);
  await pg.query(`INSERT INTO calls (customer_key, operator_number, client_number) VALUES (NULL, '0', $1)`, [ph]);
  // Another person's unmatched rows must NOT leak into this subject's bundle.
  await pg.query(`INSERT INTO messages (customer_key, channel, from_addr, body) VALUES (NULL, 'email', 'someone@else.com', 'private')`);
  await pg.query(`INSERT INTO calls (customer_key, operator_number, client_number) VALUES (NULL, '0', '+441111111111')`);

  const bundle = await gdpr.gdprExport(key);

  const bodies = (bundle.messages as { body: string }[]).map((m) => m.body).sort();
  assert.deepEqual(bodies, ["by-email", "by-phone", "matched"], "matched + both identifier sweeps disclosed, other person's excluded");
  assert.equal((bundle.chatSessions as unknown[]).length, 1, "unmatched chat session disclosed by visitor_email");
  assert.equal((bundle.calls as unknown[]).length, 1, "unmatched call disclosed by phone, other person's excluded");
});

test("gdprExport discloses the alias mapping erasure deletes", async () => {
  const key = "aliasnew@clinic.com";
  await pg.query(`INSERT INTO customer_aliases (old_key, new_key) VALUES ('aliasold@clinic.com', $1)`, [key]);
  const bundle = await gdpr.gdprExport(key);
  assert.equal((bundle.aliases as unknown[]).length, 1, "alias row disclosed (erasure deletes it)");
});

test("gdprExport without a phone on file still returns (no NULL-phone mismatch)", async () => {
  const key = "nophone@clinic.com";
  await pg.query(`INSERT INTO customer_contact (customer_key, phone) VALUES ($1, NULL)`, [key]);
  await pg.query(`INSERT INTO messages (customer_key, channel, from_addr, body) VALUES (NULL, 'email', $1, 'email-only')`, [key]);
  // A NULL phone must not make `from_addr = $2` match rows with a NULL address.
  await pg.query(`INSERT INTO messages (customer_key, channel, from_addr, body) VALUES (NULL, 'email', NULL, 'no-address')`);

  const bundle = await gdpr.gdprExport(key);

  const bodies = (bundle.messages as { body: string }[]).map((m) => m.body);
  assert.deepEqual(bodies, ["email-only"], "email sweep only; a NULL phone matches nothing");
});

test("validateCanvas rejects a stray branch handle on a non-branch node", () => {
  // trigger -> send(wait step). The single out-edge from the send node carries a
  // "true" handle it has no business having → would compile to END_JUMP.
  const canvas: AutomationCanvas = {
    nodes: [
      { id: "t", kind: "trigger", x: 0, y: 0 },
      { id: "s", kind: "wait", step: { kind: "wait", unit: "hours", amount: 1 }, x: 0, y: 1 },
      { id: "e", kind: "wait", step: { kind: "wait", unit: "hours", amount: 1 }, x: 0, y: 2 },
    ],
    edges: [
      { id: "e1", source: "t", target: "s" },
      { id: "e2", source: "s", target: "e", handle: "true" }, // <- stray handle
    ],
  };
  const errors = validateCanvas(canvas);
  assert.ok(
    errors.some((e) => e.nodeId === "s" && /default output/.test(e.message)),
    "a handled edge on a non-branch node is a validation error",
  );

  // The same canvas with a plain (handle-less) edge validates cleanly.
  canvas.edges[1] = { id: "e2", source: "s", target: "e" };
  assert.equal(validateCanvas(canvas).length, 0, "handle-less edge is accepted");
});

test("gdprExport discloses woo_customers PII for a registered non-buyer (2026-07-25 audit)", async () => {
  // The connector's registration push writes a woo_customers row whose `raw` holds
  // the username + billing/shipping address + phone — the only place that PII is
  // held for someone who registered but never ordered. A SAR must disclose it.
  const key = "jane@example.com";
  await pg.query(
    `INSERT INTO woo_customers (id, email, email_normalized, first_name, last_name, username, raw)
     VALUES (55, 'Jane@Example.com', $1, 'Jane', 'Doe', 'janed',
       '{"billing":{"address_1":"1 High St","city":"London","postcode":"E1 1AA","phone":"+447700900999"}}'::jsonb)`,
    [key],
  );
  const bundle = (await gdpr.gdprExport(key)) as Record<string, unknown>;
  const rows = (bundle.wooCustomers ?? []) as Array<Record<string, unknown>>;
  assert.equal(rows.length, 1, "the registered customer's row is disclosed");
  assert.equal(rows[0].username, "janed");
  assert.match(JSON.stringify(rows[0].raw), /447700900999/, "billing phone + address disclosed");
});
