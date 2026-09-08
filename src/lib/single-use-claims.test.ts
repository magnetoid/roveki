import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Regression tests for the v0.5.50 "silent loss" batch. Each of these guarded a
 * single-use / once-only contract that was implemented as SELECT → decide → write,
 * which on the neon-http driver (every query its own connection, no transaction)
 * lets two callers both pass the check and both write.
 *
 * They exercise the REAL exported functions; all three fail against the old code.
 *
 * Migrated onto the shared real-migration fixture (installTestDb) — the tables
 * come from the actual drizzle/*.sql migrations, so seed inserts must satisfy the
 * real schema (e.g. calls.operator_number / client_number are NOT NULL, which the
 * old hand-DDL faked away).
 */
let pg: PGlite;
let mfa: typeof import("./auth/mfa");
let callInsights: typeof import("./calls/call-insights");

before(async () => {
  ({ pg } = await installTestDb());
  mfa = await import("./auth/mfa");
  callInsights = await import("./calls/call-insights");
});

beforeEach(async () => {
  await resetTestDb();
});

after(teardownTestDb);

// mfa.ts stores sha256(code, whitespace/dashes stripped, lowercased).
const hash = (c: string) => createHash("sha256").update(c.replace(/[\s-]/g, "").toLowerCase()).digest("hex");

const seedUser = async (id: number, codes: string[]) => {
  await pg.query(
    `INSERT INTO users (id, email, email_normalized, password_hash, mfa_enabled, mfa_recovery_codes)
     VALUES ($1,$2,$2,'x',true,$3::jsonb)`,
    [id, `u${id}@x.com`, JSON.stringify(codes.map(hash))],
  );
};

// calls.operator_number / client_number are NOT NULL in the real schema; the
// action-item tests only care about ai_action_items, so give the phone legs a
// placeholder so the row is insertable.
const seedCall = async (id: number, items: string) => {
  await pg.query(
    `INSERT INTO calls (id, operator_number, client_number, ai_action_items)
     VALUES ($1, '+100', '+200', $2::jsonb)`,
    [id, items],
  );
};

test("a recovery code works exactly once", async () => {
  await seedUser(1, ["aaaa-bbbb-cccc", "dddd-eeee-ffff"]);
  assert.equal(await mfa.consumeRecoveryCode(1, "aaaa-bbbb-cccc"), true, "first use succeeds");
  assert.equal(await mfa.consumeRecoveryCode(1, "aaaa-bbbb-cccc"), false, "second use MUST be rejected");
});

test("concurrent use of the SAME code lets exactly one caller win", async () => {
  await seedUser(2, ["1111-2222-3333"]);
  const results = await Promise.all([
    mfa.consumeRecoveryCode(2, "1111-2222-3333"),
    mfa.consumeRecoveryCode(2, "1111-2222-3333"),
  ]);
  assert.equal(results.filter(Boolean).length, 1, `exactly one winner, got ${JSON.stringify(results)}`);
});

test("consuming two DIFFERENT codes concurrently never resurrects either", async () => {
  await seedUser(3, ["code-one-xxxx", "code-two-yyyy", "code-three-zz"]);

  // Both callers used to read the same 3-code snapshot and each write the whole
  // array back minus its own code — so the later write RESTORED the code the earlier
  // one had just consumed, permanently. Must be run concurrently to reproduce.
  const results = await Promise.all([
    mfa.consumeRecoveryCode(3, "code-one-xxxx"),
    mfa.consumeRecoveryCode(3, "code-two-yyyy"),
  ]);
  assert.deepEqual(results, [true, true], "two different valid codes both consume");

  assert.equal(await mfa.consumeRecoveryCode(3, "code-one-xxxx"), false, "code one must STAY consumed");
  assert.equal(await mfa.consumeRecoveryCode(3, "code-two-yyyy"), false, "code two must STAY consumed");
  assert.equal(await mfa.consumeRecoveryCode(3, "code-three-zz"), true, "the untouched code still works");
});

test("an unknown or empty recovery code is rejected", async () => {
  await seedUser(4, ["real-code-aaa"]);
  assert.equal(await mfa.consumeRecoveryCode(4, "not-a-real-code"), false);
  assert.equal(await mfa.consumeRecoveryCode(4, "   "), false);
});

test("an action item links to exactly one task; a later caller is told the winner's id", async () => {
  await seedCall(1, '[{"title":"a"},{"title":"b"}]');

  const first = await callInsights.markActionItemTask(1, 0, 100);
  const second = await callInsights.markActionItemTask(1, 0, 200);

  assert.equal(first, 100, "first caller's task id is linked");
  // The contract: the loser gets the EFFECTIVE id back so it can drop its duplicate.
  assert.equal(second, 100, "second caller must be told the pre-existing id, not its own");
});

test("CONCURRENT links to the same action item agree on one id (the double-task bug)", async () => {
  await seedCall(4, '[{"title":"a"}]');

  // The real bug only shows under interleaving: both callers SELECT before either
  // writes, so both saw taskId=null, both wrote, and each returned its OWN id —
  // the caller's "effective !== created.id" dedupe never fired → two tasks, one
  // orphaned. Both callers must come away with the SAME effective id.
  const [a, b] = await Promise.all([
    callInsights.markActionItemTask(4, 0, 100),
    callInsights.markActionItemTask(4, 0, 200),
  ]);

  assert.equal(a, b, `both callers must agree on the effective task id, got ${a} and ${b}`);
  const items = (await pg.query<{ c: { taskId?: number }[] }>(`SELECT ai_action_items c FROM calls WHERE id = 4`))
    .rows[0].c;
  assert.equal(items[0].taskId, a, "the stored link matches what both callers were told");
});

test("linking one action item does not erase a sibling item's link", async () => {
  await seedCall(2, '[{"title":"a"},{"title":"b"}]');
  await callInsights.markActionItemTask(2, 0, 10);
  await callInsights.markActionItemTask(2, 1, 20);
  const items = (await pg.query<{ c: { taskId?: number }[] }>(`SELECT ai_action_items c FROM calls WHERE id = 2`))
    .rows[0].c;
  assert.equal(items[0].taskId, 10, "index 0 link survives");
  assert.equal(items[1].taskId, 20, "index 1 link survives");
});

test("a missing call or out-of-range action item returns null", async () => {
  assert.equal(await callInsights.markActionItemTask(999, 0, 1), null, "unknown call");
  await seedCall(3, '[{"title":"only"}]');
  assert.equal(await callInsights.markActionItemTask(3, 9, 1), null, "index past the end");
});
