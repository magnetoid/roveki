import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * CHARACTERIZATION of GDPR erasure. The strongest assertion here is schema-
 * driven, not list-driven: after gdprDelete, EVERY live table that carries a
 * customer_key column must hold zero rows for the subject. gdpr.ts warns that
 * its hand-maintained CRM_TABLES list makes "a missed table a silent,
 * audited-as-complete erasure gap" — this test turns that warning into a CI
 * failure: add a customer-keyed table without wiring it into the erasure (or
 * the exclusion list below, with a reason) and the suite goes red.
 */

const SUBJECT = "erase.me@x.com";
const BYSTANDER = "keep.me@x.com";

/** customer_key-bearing tables gdprDelete deliberately does NOT sweep. */
const ERASURE_EXCLUSIONS = new Set<string>([
  // The erasure JOURNAL deliberately retains the subject's key — it's the
  // suppression record that keeps the person erased across a backup restore
  // (audit C3), lawful under Art. 17(3)(b). Not a leak.
  "gdpr_erasures",
]);

let gdpr: typeof import("@/lib/compliance/gdpr");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let client: import("@/db").SqlClient;
let schema: typeof import("@/db/schema");

before(async () => {
  const t = await installTestDb();
  db = t.db as never;
  client = { query: (q, p) => t.pg.query(q, p as unknown[]) as never };
  schema = await import("@/db/schema");
  gdpr = await import("@/lib/compliance/gdpr");
});
after(teardownTestDb);

async function seedPerson(key: string, phone: string) {
  await db.insert(schema.customerMetrics).values({ customerKey: key, email: key, ordersCount: 1, source: "woo" });
  await db.insert(schema.customerContact).values({ customerKey: key, name: "P", phone, company: "Acme" });
  await db.insert(schema.notes).values({ customerKey: key, body: "note", authorId: 1 });
  await db.insert(schema.tasks).values({ customerKey: key, title: "call", status: "open", createdBy: 1 });
  await db.insert(schema.customerTags).values({ customerKey: key, tag: "vip" });
  // What Janus recorded about them: one look, one proposed message.
  await db.insert(schema.agentActivity).values({ tool: "get_customer", risk: "read", outcome: "ok", summary: `Read the snapshot for ${key}`, customerKey: key });
  await db.insert(schema.agentProposals).values({
    tool: "send_message",
    title: `Send an email to ${key}`,
    payload: { customerKey: key, channel: "email", body: "hi" },
    customerKey: key,
    expiresAt: new Date(Date.now() + 86_400_000),
  });
  await db.insert(schema.messages).values({ customerKey: key, channel: "email", direction: "out", toAddr: key, body: "hi" });
  await db.insert(schema.chatSessions).values({ customerKey: key, visitorEmail: key, token: `tok-${key}` });
  await db
    .insert(schema.storeEvents)
    .values({ event: "order.paid", entityId: 1, deliveryId: `dlv-${key}`, customerKey: key, meta: { status: "completed" } });
  // A staff bell notification ABOUT this person: their name in the title, their
  // own words in the body, their encoded address in the href. It gained a
  // customer_key in v0.5.230 precisely so this sweep can see it — before that
  // the table held all of the above and was structurally invisible here.
  await db.insert(schema.notifications).values({
    userId: 1,
    type: "inbound_message",
    title: `New email from ${key}`,
    body: "my rash got worse after the last treatment",
    href: `/contacts/${encodeURIComponent(key)}`,
    customerKey: key,
  });
  // What the app worked out ABOUT this person: when it expected them back, how
  // likely it thought they were to leave, what it forecast they were worth. It
  // is profiling output tied to an identified individual, and unlike the two
  // rollups above nothing rebuilds or clears it — the log is append-only by
  // design, so if erasure misses it the row survives indefinitely.
  await db.insert(schema.predictionLog).values({
    customerKey: key,
    kind: "reorder_date",
    anchor: `anchor-${key}`,
    dueAt: new Date(),
    predictedDate: new Date(),
  });
}

beforeEach(async () => {
  await resetTestDb();
  await seedPerson(SUBJECT, "07111 111111");
  await seedPerson(BYSTANDER, "07222 222222");
  // Pre-contact communications the subject appears in WITHOUT a customer_key —
  // the identifier sweep must catch these too.
  await db.insert(schema.messages).values({ channel: "email", direction: "in", fromAddr: SUBJECT.toUpperCase(), toAddr: "info@shop.dev", body: "unmatched email" });
  await db.insert(schema.calls).values({ direction: "inbound", operatorNumber: "0800", clientNumber: "07111 111111", status: "completed" });
  await db.insert(schema.customerAliases).values({ oldKey: "old.identity@x.com", newKey: SUBJECT });
});

test("erasure clears EVERY customer_key-bearing table for the subject (schema-driven)", async () => {
  await gdpr.gdprDelete(SUBJECT);

  const { rows: tables } = await client.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'customer_key'`,
  );
  assert.ok(tables.length >= 20, `expected 20+ customer-keyed tables, saw ${tables.length}`);

  const leaks: string[] = [];
  for (const { table_name } of tables) {
    if (ERASURE_EXCLUSIONS.has(table_name)) continue;
    const { rows } = await client.query(
      `SELECT 1 FROM "${table_name}" WHERE customer_key = $1 LIMIT 1`,
      [SUBJECT],
    );
    if (rows.length) leaks.push(table_name);
  }
  assert.deepEqual(leaks, [], `tables still holding the erased subject: ${leaks.join(", ")}`);
});

/**
 * Customer-keyed tables `seedPerson` does not yet populate, so the erasure sweep
 * above proves NOTHING about them. A shrinking ratchet, same shape as
 * PUBLIC_ROUTES and .torsor/baseline.json: entries may be removed, never added.
 *
 * This list is the finding, not the fix. `store_events` was silently in it —
 * holding the subject's email for 400 days, never erased, while a test named
 * "schema-driven" reported success — until the coverage check below existed. It
 * is now erased; the rest of these are still unverified.
 */
const SEED_PENDING = new Set([
  "customer_product_stats",
  "segment_members",
  "omnisend_push_state",
  "customer_ownership",
  "customer_ai_summary",
  "deals",
  "customer_profile",
  "documents",
  "omnisend_contacts",
  "tracking_events",
  "push_subscriptions",
  "customer_samples",
  "customer_training",
  "automation_actions",
  "automation_enrollments",
  "complaints",
  "invoices",
  "calendar_events",
  "payment_links",
  "lead_prospects",
  "calls",
  "campaign_sends",
  "email_events",
  "landing_submissions",
  "order_drafts",
]);

test("no NEW customer-keyed table escapes the erasure sweep unseeded", async () => {
  // Why this exists: the loop above only catches a table that HAS a row for the
  // subject. `store_events` was added, stored the subject's email for 400 days,
  // and was never erased — yet the "schema-driven" test passed, because
  // seedPerson had never been taught to insert one. The check was scanning a
  // table it had guaranteed was empty.
  //
  // So assert coverage, not just absence: a new customer_key table now fails HERE
  // (with the fix being one line in seedPerson) instead of passing silently and
  // leaving an audited-as-complete erasure gap in production.
  const { rows: tables } = await client.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'customer_key'`,
  );
  const unseeded: string[] = [];
  const nowCovered: string[] = [];
  for (const { table_name } of tables) {
    if (ERASURE_EXCLUSIONS.has(table_name)) continue;
    const { rows } = await client.query(`SELECT 1 FROM "${table_name}" WHERE customer_key = $1 LIMIT 1`, [SUBJECT]);
    if (!rows.length) {
      if (!SEED_PENDING.has(table_name)) unseeded.push(table_name);
    } else if (SEED_PENDING.has(table_name)) {
      nowCovered.push(table_name);
    }
  }
  assert.deepEqual(
    unseeded,
    [],
    `seedPerson inserts no row for these customer-keyed tables, so the erasure sweep above proves ` +
      `nothing about them. Add one row per table to seedPerson (do NOT add them to SEED_PENDING — ` +
      `that list may only shrink):\n  ${unseeded.join("\n  ")}`,
  );
  // Ratchet: once a table is genuinely covered it must leave the list, so the
  // backlog can only get smaller and can't quietly refill.
  assert.deepEqual(
    nowCovered,
    [],
    `these are seeded now and verified by the sweep — remove them from SEED_PENDING:\n  ${nowCovered.join("\n  ")}`,
  );
});

test("the identifier sweep catches unmatched communications; aliases go too", async () => {
  const counts = await gdpr.gdprDelete(SUBJECT);

  const { rows: unmatchedMsgs } = await client.query(
    `SELECT 1 FROM messages WHERE lower(from_addr) = $1 OR from_addr = $2`,
    [SUBJECT, "07111 111111"],
  );
  assert.equal(unmatchedMsgs.length, 0, "pre-contact email swept by identifier");
  const { rows: unmatchedCalls } = await client.query(`SELECT 1 FROM calls WHERE client_number = $1`, ["07111 111111"]);
  assert.equal(unmatchedCalls.length, 0, "pre-contact call swept by phone");
  const { rows: aliases } = await client.query(`SELECT 1 FROM customer_aliases`);
  assert.equal(aliases.length, 0, "alias rows keyed old/new both cleared");
  assert.ok((counts.messages ?? 0) >= 2, "counts include the identifier-swept rows");
});

test("erasure never touches a bystander's data", async () => {
  await gdpr.gdprDelete(SUBJECT);
  const { rows: m } = await client.query(`SELECT 1 FROM customer_metrics WHERE customer_key = $1`, [BYSTANDER]);
  const { rows: msg } = await client.query(`SELECT 1 FROM messages WHERE customer_key = $1`, [BYSTANDER]);
  assert.equal(m.length, 1);
  assert.equal(msg.length, 1);
  const { rows: contact } = await client.query(`SELECT phone FROM customer_contact WHERE customer_key = $1`, [BYSTANDER]);
  assert.equal(contact.length, 1, "bystander contact intact");
});
