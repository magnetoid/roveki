import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Settings → MCP shows "Last used" so a user can verify their AI client really
 * connects. getUserByMcpKey (the MCP server's auth lookup) stamps
 * users.mcp_key_last_used_at on success — throttled to one write per 5 minutes
 * so a chatty client doesn't turn auth into a write-per-call.
 */

let usersLib: typeof import("./users");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let getClient: typeof import("@/db").getClient;

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  usersLib = await import("./users");
  ({ getClient } = await import("@/db"));
});
after(teardownTestDb);
beforeEach(resetTestDb);

const lastUsed = async (id: number) =>
  (await getClient().query(`SELECT mcp_key_last_used_at t FROM users WHERE id = $1`, [id])).rows[0]?.t as
    | string
    | null;

test("a successful MCP key lookup stamps last-used; a stale stamp is refreshed", async () => {
  await db.insert(schema.users).values({
    id: 1, email: "a@x.com", emailNormalized: "a@x.com", passwordHash: "x", role: "admin", active: true,
    mcpKey: "mcp_testkey123",
  });

  assert.equal(await lastUsed(1), null, "starts unset");

  const u = await usersLib.getUserByMcpKey("mcp_testkey123");
  assert.equal(u?.id, 1, "key resolves to its owner");
  const first = await lastUsed(1);
  assert.ok(first, "stamped on first authenticated use");

  // A stamp older than the 5-minute throttle gets refreshed.
  await getClient().query(`UPDATE users SET mcp_key_last_used_at = now() - interval '1 hour' WHERE id = 1`);
  await usersLib.getUserByMcpKey("mcp_testkey123");
  const refreshed = await lastUsed(1);
  assert.ok(refreshed && new Date(refreshed).getTime() > Date.now() - 60_000, "stale stamp refreshed");

  // Inside the throttle window the stamp is left alone (no write-per-call).
  // (Compare as strings — PGlite returns Date objects, and two equal-time Date
  // instances are different references.)
  const before = String(await lastUsed(1));
  await usersLib.getUserByMcpKey("mcp_testkey123");
  assert.equal(String(await lastUsed(1)), before, "throttled — unchanged within 5 minutes");
});

test("wrong or inactive keys neither resolve nor stamp", async () => {
  await db.insert(schema.users).values({
    id: 2, email: "b@x.com", emailNormalized: "b@x.com", passwordHash: "x", role: "admin", active: false,
    mcpKey: "mcp_inactive456",
  });
  assert.equal(await usersLib.getUserByMcpKey("mcp_wrong"), null);
  assert.equal(await usersLib.getUserByMcpKey("mcp_inactive456"), null, "inactive owner rejected");
  assert.equal(await lastUsed(2), null, "no stamp for a rejected lookup");
});
