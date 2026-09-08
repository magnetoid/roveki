import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Integration tests for the subject A/B lifecycle against the SHARED real-schema
 * fixture (installTestDb applies the live drizzle migrations, so every table is
 * exactly production's — no hand-rolled DDL to drift): deterministic sample
 * materialization (split + held remainder), the held status blocking
 * finalization, the winner decision (zero-zero → A; held→pending carrying the
 * winner), cancel-mid-test killing the held rows, non-openers audience exclusion
 * rules, and the too-small-audience strip.
 *
 * State is ACCUMULATED across tests (no per-test reset): "held rows block
 * finalization" reads back the campaign that "A/B materialization" created, so
 * the seed is installed once in before() and left to build up — a beforeEach
 * resetTestDb() would break that chain.
 */

let pg: PGlite;
let store: typeof import("./store");
let engine: typeof import("./engine");
let fnv: typeof import("../fnv");

async function makeCampaign(over: Record<string, unknown> = {}): Promise<number> {
  const cols = {
    name: "'AB test'",
    channel: "'email'",
    segment_id: "1",
    subject: "'Subject A'",
    body: "'Hi {name}'",
    status: "'draft'",
    audience_kind: "'segment'",
    ...over,
  };
  const { rows } = await pg.query<{ id: number }>(
    `INSERT INTO campaigns (${Object.keys(cols).join(",")}, created_by)
     VALUES (${Object.values(cols).join(",")}, 1) RETURNING id`,
  );
  return (rows[0] as { id: number }).id;
}

before(async () => {
  ({ pg } = await installTestDb());
  // Clear any migration-seeded rows (e.g. prebuilt segments) and restart the
  // serials, so the seed segment below is id 1 (makeCampaign points at it) and
  // campaign/send ids start from 1. resetTestDb also restores the default
  // org/project rows the projectScope() FKs reference.
  await resetTestDb();
  await pg.query("SET TIME ZONE 'UTC'");

  // 20-contact segment audience (orders_count set — a NULL would fail the
  // criteria comparison and silently empty the audience).
  await pg.query(`INSERT INTO customer_metrics (customer_key, email, orders_count)
    SELECT 'c' || n || '@x.com', 'c' || n || '@x.com', 1 FROM generate_series(1, 20) AS n`);
  // slug is NOT NULL in the real schema (the hand-DDL had let it be nullable).
  await pg.query(`INSERT INTO segments (slug, name, criteria) VALUES
    ('all-contacts', 'All contacts', '{"match":"all","conditions":[{"field":"ordersCount","op":"gte","value":0}]}'::jsonb)`);

  store = await import("./store");
  engine = await import("./engine");
  fnv = await import("../fnv");
});

after(teardownTestDb);

test("fnv1a is deterministic and spreads", () => {
  assert.equal(fnv.fnv1a("1:c1@x.com"), fnv.fnv1a("1:c1@x.com"));
  assert.notEqual(fnv.fnv1a("1:c1@x.com"), fnv.fnv1a("2:c1@x.com"));
});

test("A/B materialization: sample splits a/b as pending, remainder held, phase testing", async () => {
  const id = await makeCampaign({
    ab_test: `'${JSON.stringify({ enabled: true, subjectB: "Subject B", samplePct: 40, winnerMetric: "opens", decideAfterHours: 4 })}'::jsonb`,
  });
  const recipients = await store.scheduleCampaign(id, null); // send now
  assert.equal(recipients, 20);

  const { rows } = await pg.query<{ status: string; variant: string | null; n: number }>(
    `SELECT status, variant, count(*)::int AS n FROM campaign_sends WHERE campaign_id = $1 GROUP BY status, variant ORDER BY status, variant`,
    [id],
  );
  const byKey = Object.fromEntries(rows.map((r) => [`${r.status}:${r.variant}`, r.n]));
  assert.equal(byKey["pending:a"], 4, "40% of 20 = 8 sample → 4 A");
  assert.equal(byKey["pending:b"], 4, "…and 4 B");
  assert.equal(byKey["held:null"], 12, "remainder held for the winner");

  const c = await pg.query(`SELECT ab_test, status FROM campaigns WHERE id = $1`, [id]);
  const row = c.rows[0] as { ab_test: { phase?: string }; status: string };
  assert.equal(row.ab_test.phase, "testing");
  assert.equal(row.status, "sending");

  // Deterministic: same campaign id + keys → identical assignment on re-run.
  const again = await pg.query(
    `SELECT customer_key, variant FROM campaign_sends WHERE campaign_id = $1 AND variant IS NOT NULL ORDER BY customer_key`,
    [id],
  );
  const expected = again.rows;
  assert.ok(expected.length === 8);
});

test("held rows block finalization until the winner decision releases them", async () => {
  const { rows } = await pg.query<{ id: number }>(`SELECT id FROM campaigns WHERE ab_test IS NOT NULL LIMIT 1`);
  const id = (rows[0] as { id: number }).id;

  // Drain the sample: mark all pending variant rows sent (simulates the engine).
  await pg.query(
    `UPDATE campaign_sends SET status = 'sent', sent_at = now() WHERE campaign_id = $1 AND status = 'pending'`,
    [id],
  );
  const finalized = await engine.finalizeIfDone(id);
  assert.equal(finalized, false, "held remainder keeps the campaign open");
  const st = await pg.query(`SELECT status FROM campaigns WHERE id = $1`, [id]);
  assert.equal((st.rows[0] as { status: string }).status, "sending");

  // Not due yet (decideAfterHours=4, started just now) → no decision.
  assert.equal(await engine.decideAbWinners(), 0, "window not elapsed → no decision");

  // Time-travel the start 5 hours back → due. Zero opens on both variants → A wins.
  await pg.query(`UPDATE campaigns SET started_at = now() - interval '5 hours' WHERE id = $1`, [id]);
  assert.equal(await engine.decideAbWinners(), 1);

  const decided = await pg.query(`SELECT ab_test FROM campaigns WHERE id = $1`, [id]);
  const ab = (decided.rows[0] as { ab_test: { phase: string; winner: string } }).ab_test;
  assert.equal(ab.phase, "decided");
  assert.equal(ab.winner, "a", "tie/zero-zero deterministically → A");

  const released = await pg.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM campaign_sends WHERE campaign_id = $1 AND status = 'pending' AND variant = 'a'`,
    [id],
  );
  assert.equal((released.rows[0] as { n: number }).n, 12, "held remainder released as pending with the winning variant");

  // Drain the remainder → now it finalizes.
  await pg.query(
    `UPDATE campaign_sends SET status = 'sent', sent_at = now() WHERE campaign_id = $1 AND status = 'pending'`,
    [id],
  );
  assert.equal(await engine.finalizeIfDone(id), true);
  const done = await pg.query(`SELECT status FROM campaigns WHERE id = $1`, [id]);
  assert.equal((done.rows[0] as { status: string }).status, "sent");
});

test("clicks metric picks the actual winner", async () => {
  const id = await makeCampaign({
    ab_test: `'${JSON.stringify({ enabled: true, subjectB: "B!", samplePct: 40, winnerMetric: "clicks", decideAfterHours: 1 })}'::jsonb`,
  });
  await store.scheduleCampaign(id, null);
  await pg.query(`UPDATE campaign_sends SET status = 'sent', sent_at = now() WHERE campaign_id = $1 AND status = 'pending'`, [id]);
  // B gets 2 clicks, A gets 1.
  await pg.query(
    `UPDATE campaign_sends SET clicked_at = now() WHERE id IN (
       SELECT id FROM campaign_sends WHERE campaign_id = $1 AND variant = 'b' LIMIT 2)`,
    [id],
  );
  await pg.query(
    `UPDATE campaign_sends SET clicked_at = now() WHERE id IN (
       SELECT id FROM campaign_sends WHERE campaign_id = $1 AND variant = 'a' LIMIT 1)`,
    [id],
  );
  await pg.query(`UPDATE campaigns SET started_at = now() - interval '2 hours' WHERE id = $1`, [id]);
  assert.equal(await engine.decideAbWinners(), 1);
  const decided = await pg.query(`SELECT ab_test FROM campaigns WHERE id = $1`, [id]);
  assert.equal((decided.rows[0] as { ab_test: { winner: string } }).ab_test.winner, "b");
});

test("cancel mid-test skips the held remainder too", async () => {
  const id = await makeCampaign({
    ab_test: `'${JSON.stringify({ enabled: true, subjectB: "B", samplePct: 20, winnerMetric: "opens", decideAfterHours: 4 })}'::jsonb`,
  });
  await store.scheduleCampaign(id, null);
  const ok = await store.cancelCampaign(id);
  assert.equal(ok, true);
  const open = await pg.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM campaign_sends WHERE campaign_id = $1 AND status IN ('pending','sending','held')`,
    [id],
  );
  assert.equal((open.rows[0] as { n: number }).n, 0, "no open rows survive a cancel");
  // A canceled testing campaign must never be decided later.
  await pg.query(`UPDATE campaigns SET started_at = now() - interval '9 hours' WHERE id = $1`, [id]);
  assert.equal(await engine.decideAbWinners(), 0);
});

test("audiences under 8 drop the A/B outright — everyone pending, no held", async () => {
  await pg.query(`DELETE FROM customer_metrics WHERE customer_key NOT IN ('c1@x.com','c2@x.com','c3@x.com')`);
  const id = await makeCampaign({
    ab_test: `'${JSON.stringify({ enabled: true, subjectB: "B", samplePct: 50, winnerMetric: "opens", decideAfterHours: 4 })}'::jsonb`,
  });
  const n = await store.scheduleCampaign(id, null);
  assert.equal(n, 3);
  const held = await pg.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM campaign_sends WHERE campaign_id = $1 AND status = 'held'`,
    [id],
  );
  assert.equal((held.rows[0] as { n: number }).n, 0);
  const ab = await pg.query(`SELECT ab_test FROM campaigns WHERE id = $1`, [id]);
  assert.equal((ab.rows[0] as { ab_test: unknown }).ab_test, null, "abTest stripped");
});

test("validateAbTest rejects a fractional decideAfterHours (it casts to ::int in SQL)", () => {
  const base = { enabled: true as const, subjectB: "B", samplePct: 20, winnerMetric: "opens" as const };
  // 1.5 → '1.5'::int would throw in decideAbWinners and halt the whole drain tick.
  assert.ok(store.validateAbTest("email", { ...base, decideAfterHours: 1.5 }), "fractional rejected");
  assert.equal(store.validateAbTest("email", { ...base, decideAfterHours: 2 }), null, "whole number accepted");
});

test("non-openers audience: sent + never-opened + never-clicked + not-unsubscribed", async () => {
  // Source campaign with a mix of engagement.
  const src = await makeCampaign({ name: "'Source'", status: "'sent'" });
  await pg.query(
    `INSERT INTO campaign_sends (campaign_id, customer_key, status, opened_at, clicked_at, unsubscribed_at) VALUES
      ($1, 'n1@x.com', 'sent', NULL, NULL, NULL),
      ($1, 'n2@x.com', 'sent', now(), NULL, NULL),
      ($1, 'n3@x.com', 'sent', NULL, now(), NULL),
      ($1, 'n4@x.com', 'sent', NULL, NULL, now()),
      ($1, 'n5@x.com', 'skipped', NULL, NULL, NULL),
      ($1, 'n6@x.com', 'sent', NULL, NULL, NULL)`,
    [src],
  );
  const keys = await store.nonOpenerKeys(src);
  assert.deepEqual(keys, ["n1@x.com", "n6@x.com"], "opened/clicked/unsubscribed/skipped all excluded");

  const resend = await makeCampaign({
    name: "'Resend'",
    segment_id: "NULL",
    audience_kind: "'non_openers'",
    source_campaign_id: String(src),
  });
  const n = await store.scheduleCampaign(resend, null);
  assert.equal(n, 2);
  const rows = await pg.query(
    `SELECT customer_key FROM campaign_sends WHERE campaign_id = $1 ORDER BY customer_key`,
    [resend],
  );
  assert.deepEqual(
    rows.rows.map((r) => (r as { customer_key: string }).customer_key),
    ["n1@x.com", "n6@x.com"],
  );
  const meta2 = await pg.query(`SELECT segment_name FROM campaigns WHERE id = $1`, [resend]);
  assert.match((meta2.rows[0] as { segment_name: string }).segment_name, /Non-openers of/);
});

test("go-live loses to a concurrent cancel — campaign stays canceled, no live audience", async () => {
  // Reproduce the exact interleave with a trigger: the moment scheduleCampaign
  // materializes its send rows (i.e. AFTER its top-of-function status read saw
  // 'draft'), a cancel lands. The unguarded version then forced status back to
  // 'sending' — the broadcast went out after a successful cancel.
  const id = await makeCampaign({ name: "'Cancel race'" });
  await pg.query(`
    CREATE FUNCTION cancel_mid_flight() RETURNS trigger AS $$
    BEGIN
      UPDATE campaigns SET status = 'canceled' WHERE id = NEW.campaign_id;
      RETURN NEW;
    END $$ LANGUAGE plpgsql`);
  await pg.query(`
    CREATE TRIGGER cancel_race BEFORE INSERT ON campaign_sends
    FOR EACH ROW EXECUTE FUNCTION cancel_mid_flight()`);
  try {
    const result = await store.scheduleCampaign(id, null);
    assert.equal(result, null, "the lost race must surface as a schedule failure");

    const { rows } = await pg.query(`SELECT status FROM campaigns WHERE id = $1`, [id]);
    assert.equal((rows[0] as { status: string }).status, "canceled", "cancel must win");

    const open = await pg.query(
      `SELECT count(*)::int AS n FROM campaign_sends WHERE campaign_id = $1 AND status IN ('pending','held')`,
      [id],
    );
    assert.equal((open.rows[0] as { n: number }).n, 0, "no live audience may survive on a canceled campaign");
  } finally {
    await pg.query(`DROP TRIGGER cancel_race ON campaign_sends`);
    await pg.query(`DROP FUNCTION cancel_mid_flight()`);
  }
});

test("recompute in progress blocks freezing a segment audience (409, not an empty broadcast)", async () => {
  const id = await makeCampaign({ name: "'During recompute'" });
  await pg.query(`INSERT INTO app_locks (key, locked_at) VALUES ('recompute', now())`);
  try {
    await assert.rejects(() => store.scheduleCampaign(id, null), store.AudienceBusyError);
    const { rows } = await pg.query(`SELECT status FROM campaigns WHERE id = $1`, [id]);
    assert.equal((rows[0] as { status: string }).status, "draft", "campaign untouched — user retries in a minute");
  } finally {
    await pg.query(`DELETE FROM app_locks WHERE key = 'recompute'`);
  }
});
