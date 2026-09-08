import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Regression tests for the 2026-07-10 debug sweep (second batch):
 *  - gdprDelete now covers EVERY customer_key PII table (was 8 of ~32) and runs
 *    the whole list cleanly (also a typo guard on the table names).
 *  - mergeCredentials merges/removes at the jsonb level so concurrent settings
 *    writers don't clobber each other's untouched fields.
 *
 * Runs against the REAL migration-backed schema (shared fixture) rather than the
 * hand-rolled stubs it used to CREATE — so "runs the whole list cleanly" is now
 * a genuine assertion that every table gdprDelete names actually exists in prod.
 */

// Mirror of gdpr.ts's delete set (customer_key-keyed) — kept here so a rename in
// gdpr.ts without updating this test is caught by the coverage assertion below.
const CRM_TABLES = [
  "email_events", "campaign_sends", "automation_actions", "automation_enrollments",
  "messages", "calls", "complaints", "chat_sessions", "documents", "customer_samples",
  "customer_training", "tracking_events", "calendar_events", "push_subscriptions",
  "omnisend_contacts", "omnisend_push_state", "segment_members", "lead_prospects",
  "customer_ai_summary", "notes", "tasks", "deals",
  "customer_tags", "customer_ownership", "customer_contact", "customer_profile",
  "customer_product_stats", "customer_metrics",
];
const EMAIL_FALLBACK = ["landing_submissions", "invoices", "payment_links"];

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let gdpr: typeof import("./compliance/gdpr");
let settings: typeof import("./settings");

before(async () => {
  ({ pg } = await installTestDb());
  gdpr = await import("./compliance/gdpr");
  settings = await import("./settings");
});

beforeEach(async () => {
  await resetTestDb();
});

after(teardownTestDb);

test("gdprDelete runs the whole table list cleanly and removes the subject's PII", async () => {
  const key = "kim@clinic.com";
  // Seed a representative spread of the previously-MISSED tables + a covered one.
  // Each insert now supplies the columns the REAL schema marks NOT NULL — the
  // extra columns are inert to gdprDelete, which filters only on customer_key/email.
  await pg.query(`INSERT INTO messages (customer_key, channel, body) VALUES ($1, 'email', 'x')`, [key]);
  await pg.query(`INSERT INTO calls (customer_key, operator_number, client_number) VALUES ($1, '0', '0')`, [key]);
  await pg.query(`INSERT INTO complaints (customer_key, body, created_by) VALUES ($1, 'x', 1)`, [key]);
  await pg.query(`INSERT INTO documents (customer_key, filename, url) VALUES ($1, 'f', 'u')`, [key]);
  await pg.query(`INSERT INTO notes (customer_key, author_id, body) VALUES ($1, 1, 'x')`, [key]);
  await pg.query(`INSERT INTO customer_metrics (customer_key) VALUES ($1)`, [key]);
  await pg.query(`INSERT INTO push_subscriptions (customer_key, endpoint, p256dh, auth) VALUES ($1, 'e1', 'p', 'a')`, [key]);
  await pg.query(`INSERT INTO landing_submissions (customer_key, page_id, email) VALUES (NULL, 1, $1)`, [key]); // email-only row
  await pg.query(`INSERT INTO invoices (customer_key, email) VALUES ($1, $1)`, [key]);
  await pg.query(`INSERT INTO customer_aliases (old_key, new_key) VALUES ($1, 'other')`, [key]);
  // A different customer's rows must survive.
  await pg.query(`INSERT INTO messages (customer_key, channel, body) VALUES ('someone@else.com', 'email', 'x')`);

  const out = await gdpr.gdprDelete(key);

  // Every table in the list produced a count key (proves no name typo → no throw).
  for (const t of [...CRM_TABLES, ...EMAIL_FALLBACK, "customer_aliases"]) assert.ok(t in out, `missing table in result: ${t}`);
  assert.equal(out.messages, 1);
  assert.equal(out.calls, 1);
  assert.equal(out.complaints, 1);
  assert.equal(out.landing_submissions, 1, "email-only landing submission removed via email fallback");
  assert.equal(out.invoices, 1);
  assert.equal(out.customer_aliases, 1);
  const remaining = await pg.query<{ n: number }>(`SELECT count(*)::int n FROM messages`);
  assert.equal(remaining.rows[0].n, 1, "the other customer's message is untouched");
});

test("mergeCredentials merges new keys without clobbering existing ones, and removes cleared keys", async () => {
  await settings.mergeCredentials({ twilioAuthToken: "AAA" });
  await settings.mergeCredentials({ wordpressStatus: { lastSeenAt: "2026-07-10" } });
  // Simulates the documented race: an admin key-save then an unattended WP ping.
  const { rows: r1 } = await pg.query<{ value: Record<string, unknown> }>(`SELECT value FROM settings WHERE key = 'credentials'`);
  assert.equal(r1[0].value.twilioAuthToken, "AAA", "earlier field must survive the later merge");
  assert.deepEqual(r1[0].value.wordpressStatus, { lastSeenAt: "2026-07-10" });

  // Clearing a key removes it (→ env fallback), leaving the rest intact.
  await settings.mergeCredentials({}, ["twilioAuthToken"]);
  const { rows: r2 } = await pg.query<{ value: Record<string, unknown> }>(`SELECT value FROM settings WHERE key = 'credentials'`);
  assert.ok(!("twilioAuthToken" in r2[0].value), "cleared key is removed");
  assert.deepEqual(r2[0].value.wordpressStatus, { lastSeenAt: "2026-07-10" }, "untouched key remains");
});
