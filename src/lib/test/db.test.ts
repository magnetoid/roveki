import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "./db";

/**
 * Smoke test for the shared fixture itself: the REAL migrations apply cleanly
 * to PGlite, the holder serves both access styles, and reset preserves the
 * default org/project seed. Also logs the boot time so we know whether the
 * dumpDataDir cache is ever worth building.
 */
before(async () => {
  const t0 = Date.now();
  await installTestDb();
  console.info(`[test-db] migrations applied in ${Date.now() - t0}ms`);
});
after(teardownTestDb);

test("real migrations produce the live schema (spot-check recent tables)", async () => {
  const { getClient } = await import("@/db");
  const { rows } = await getClient().query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
  );
  const names = new Set(rows.map((r) => r.tablename));
  // One old table, one mid-history, and the two newest (0080/0081) — if these
  // exist, the whole chain applied.
  for (const t of ["customer_metrics", "automation_step_designs", "customer_aliases", "company_canonical"]) {
    assert.ok(names.has(t), `expected table ${t}`);
  }
});

test("holder serves drizzle and raw paths against the same database", async () => {
  const { getClient, getDb } = await import("@/db");
  const { users } = await import("@/db/schema");
  const db = await getDb();
  await db.insert(users).values({
    email: "fixture@test.dev",
    emailNormalized: "fixture@test.dev",
    name: "Fixture",
    role: "admin",
    passwordHash: "x",
  });
  const { rows } = await getClient().query<{ email: string }>(`SELECT email FROM users`);
  assert.deepEqual(
    rows.map((r) => r.email),
    ["fixture@test.dev"],
  );
});

test("resetTestDb truncates but keeps the default org/project seed", async () => {
  await resetTestDb();
  const { getClient } = await import("@/db");
  const users = await getClient().query(`SELECT 1 FROM users`);
  assert.equal(users.rows.length, 0, "user rows truncated");
  const proj = await getClient().query<{ id: string }>(`SELECT id FROM projects`);
  assert.deepEqual(
    proj.rows.map((r) => r.id),
    ["default"],
    "default project restored for projectScope() FKs",
  );
});
