import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Password-reset tokens: single-use (a link works exactly once), time-boxed
 * (expired links are rejected), latest-only (minting a new token invalidates the
 * user's earlier unused ones), and the raw token is never stored.
 *
 * Runs against the REAL migrated schema. `password_reset_tokens.user_id` carries
 * a FK to `users(id)` (which the old hand-DDL faked away), so every user the
 * tests mint a token for must exist first — seeded in beforeEach.
 */
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let mod: typeof import("./password-reset");

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

// Every user_id these tests reference; the FK to users(id) requires real rows.
const USER_IDS = [42, 7, 99, 500];

before(async () => {
  ({ pg } = await installTestDb());
  mod = await import("./password-reset");
});

beforeEach(async () => {
  await resetTestDb();
  for (const id of USER_IDS) {
    await pg.query(
      "INSERT INTO users (id, email, email_normalized, password_hash) VALUES ($1, $2, $3, 'salt:hash')",
      [id, `u${id}@example.com`, `u${id}@example.com`],
    );
  }
});

after(teardownTestDb);

test("a fresh token resolves to its user id exactly once (single-use)", async () => {
  const raw = await mod.createResetToken(42, "1.2.3.4");
  assert.equal(await mod.consumeResetToken(raw), 42);
  // Second use is rejected — the link is burned.
  assert.equal(await mod.consumeResetToken(raw), null);
});

test("the raw token is never stored — only its sha256", async () => {
  const raw = await mod.createResetToken(7, null);
  const { rows } = await pg.query<{ token_hash: string }>("SELECT token_hash FROM password_reset_tokens WHERE user_id = 7");
  assert.ok(rows.every((r) => r.token_hash !== raw), "raw token must not appear in the DB");
  assert.ok(rows.some((r) => r.token_hash === sha256(raw)), "the stored hash is sha256(raw)");
});

test("an expired token is rejected", async () => {
  const raw = "expired-token-value";
  await pg.query("INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now() - interval '1 minute')", [
    99,
    sha256(raw),
  ]);
  assert.equal(await mod.consumeResetToken(raw), null);
});

test("minting a new token invalidates the user's earlier unused token", async () => {
  const first = await mod.createResetToken(500, null);
  const second = await mod.createResetToken(500, null);
  // The first link no longer works; only the newest does.
  assert.equal(await mod.consumeResetToken(first), null);
  assert.equal(await mod.consumeResetToken(second), 500);
});

test("garbage / empty tokens resolve to null, never a user", async () => {
  assert.equal(await mod.consumeResetToken(""), null);
  assert.equal(await mod.consumeResetToken("not-a-real-token"), null);
});
