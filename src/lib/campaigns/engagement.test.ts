import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Integration tests for engagement recording against the REAL migrated schema
 * (shared PGlite fixture, not hand-rolled DDL): unique first-touch semantics (a
 * replayed pixel can't inflate counters), the click→open backfill (Apple MPP
 * hides pixels but clicks still prove opens), and the unsubscribe consent
 * write — the channel-scoped tag that canContact enforces for email while
 * leaving SMS reachable. Omnisend is never written.
 *
 * These tests are intentionally CUMULATIVE and share one seeded DB across the
 * file (e.g. "click backfills the open" asserts open_count === 2, which only
 * holds because the prior test's open on send 1 persisted). So the seed runs
 * once in before() and is NOT reset per-test — a beforeEach(resetTestDb) would
 * truncate that shared state and break the intended assertions.
 */

let pg: PGlite;
let engagement: typeof import("./engagement");
let consent: typeof import("../messaging/consent");

before(async () => {
  ({ pg } = await installTestDb());
  // Clean slate (fixture is fresh, but keep the seed deterministic) — restores
  // the default org/project rows the tenant-scoped inserts below FK to.
  await resetTestDb();
  await pg.query("SET TIME ZONE 'UTC'");

  // Real schema: users.email / email_normalized / password_hash are all NOT
  // NULL (the hand-DDL faked users down to id/role/active). The unsubscribe
  // path needs an active admin to author its activity note.
  await pg.query(
    `INSERT INTO users (email, email_normalized, password_hash, role, active)
       VALUES ('admin@x.com', 'admin@x.com', 'x', 'admin', true)`,
  );
  // Real schema: campaigns.created_by is NOT NULL with no default (hand-DDL
  // omitted it); org_id/project_id default to 'default'.
  await pg.query(
    `INSERT INTO campaigns (name, channel, status, created_by) VALUES ('July promo', 'email', 'sending', 1)`,
  );
  await pg.query(`INSERT INTO campaign_sends (campaign_id, customer_key, to_addr) VALUES
    (1, 'a@x.com', 'a@x.com'), (1, 'b@x.com', 'b@x.com'), (1, 'c@x.com', 'c@x.com')`);

  engagement = await import("./engagement");
  consent = await import("../messaging/consent");
});

after(teardownTestDb);

test("repeat opens: two events, one openedAt, counter counts unique recipients", async () => {
  await engagement.recordOpen(1, "Mozilla/5.0");
  await engagement.recordOpen(1, "Mozilla/5.0");
  const events = await pg.query("SELECT count(*)::int AS n FROM email_events WHERE send_id = 1 AND type = 'open'");
  assert.equal((events.rows[0] as { n: number }).n, 2, "every hit logged");
  const c = await pg.query("SELECT open_count FROM campaigns WHERE id = 1");
  assert.equal((c.rows[0] as { open_count: number }).open_count, 1, "unique counter not inflated by replays");
});

test("a click backfills the open (MPP-suppressed pixel) and both counters move once", async () => {
  await engagement.recordClick(2, "https://shop.example.com/p", "UA");
  const row = await pg.query("SELECT opened_at, clicked_at FROM campaign_sends WHERE id = 2");
  const r = row.rows[0] as { opened_at: string | null; clicked_at: string | null };
  assert.ok(r.clicked_at, "click recorded");
  assert.ok(r.opened_at, "open backfilled from the click");
  const c = await pg.query("SELECT open_count, click_count FROM campaigns WHERE id = 1");
  assert.deepEqual(c.rows[0], { open_count: 2, click_count: 1 });
});

test("unknown sendId is a silent no-op", async () => {
  await engagement.recordOpen(999, null);
  const events = await pg.query("SELECT count(*)::int AS n FROM email_events WHERE send_id = 999");
  assert.equal((events.rows[0] as { n: number }).n, 0);
});

test("unsubscribe: tag written, canContact blocks email but not sms, idempotent repeat", async () => {
  const first = await engagement.recordUnsubscribe(3, "UA", "1.2.3.4", "one_click");
  assert.ok(first);
  assert.equal(first.customerKey, "c@x.com");
  assert.equal(first.changed, true);

  const email = await consent.canContact("c@x.com", "email");
  assert.deepEqual(email, { ok: false, reason: "unsubscribed" }, "email blocked by our own unsubscribe");
  const sms = await consent.canContact("c@x.com", "sms");
  assert.equal(sms.ok, true, "channel-scoped — SMS still reachable");

  const note = await pg.query("SELECT count(*)::int AS n FROM notes WHERE entity_id = 'c@x.com'");
  assert.equal((note.rows[0] as { n: number }).n, 1, "activity note recorded");
  const auditRows = await pg.query("SELECT action FROM audit_log WHERE entity_id = 'c@x.com'");
  assert.equal((auditRows.rows[0] as { action: string }).action, "consent.opt_out");

  const repeat = await engagement.recordUnsubscribe(3, "UA", "1.2.3.4", "page");
  assert.ok(repeat);
  assert.equal(repeat.changed, false, "second unsubscribe is a no-op repeat");
  const c = await pg.query("SELECT unsubscribe_count FROM campaigns WHERE id = 1");
  assert.equal((c.rows[0] as { unsubscribe_count: number }).unsubscribe_count, 1);
  const notes2 = await pg.query("SELECT count(*)::int AS n FROM notes WHERE entity_id = 'c@x.com'");
  assert.equal((notes2.rows[0] as { n: number }).n, 1, "no duplicate note on repeat");
});

test("unsubscribeState is read-only and masks the address", async () => {
  const before2 = await pg.query("SELECT unsubscribe_count FROM campaigns WHERE id = 1");
  const state = await engagement.unsubscribeState(1);
  assert.ok(state);
  assert.ok(state.maskedEmail.includes("@x.com") && state.maskedEmail.includes("•"), "address masked");
  assert.equal(state.alreadyUnsubscribed, false);
  const after2 = await pg.query("SELECT unsubscribe_count FROM campaigns WHERE id = 1");
  assert.deepEqual(after2.rows, before2.rows, "state read writes nothing");
});
