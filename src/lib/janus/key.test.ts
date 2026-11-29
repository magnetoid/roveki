import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * JANUS'S KEY IS SHOWN ONCE AND NEVER STORED.
 *
 * The staff MCP keys live in the database in plain text and can be revealed
 * again from Settings. That is a deliberate convenience for a person pasting a
 * key into their own AI client. Janus's key opens a wider door — every tool,
 * with writes — so it gets the stricter rule: only a SHA-256 hash is kept, the
 * plain key is returned exactly once at generation, and a new key replaces the
 * old one outright.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let key: typeof import("./key");
let settings: typeof import("@/lib/settings");

before(async () => {
  ({ pg } = await installTestDb());
  key = await import("./key");
  settings = await import("@/lib/settings");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({}); // clears the in-process settings cache
});

test("a generated key verifies, and only its hash is stored", async () => {
  const plain = await key.generateJanusKey();
  assert.match(plain, /^janus_[0-9a-f]{48}$/);
  assert.equal(await key.verifyJanusKey(plain), true);
  const { rows } = await pg.query<{ value: Record<string, unknown> }>(`select value from settings where key = 'credentials'`);
  const stored = JSON.stringify(rows[0].value);
  assert.ok(!stored.includes(plain), "the plain key was written to the settings row");
  assert.ok(!stored.includes(plain.slice("janus_".length)), "the key's secret part was written to the settings row");
  assert.match(String(rows[0].value.janusKeyHash), /^[0-9a-f]{64}$/);
});

test("anything that is not the key is refused", async () => {
  assert.equal(await key.verifyJanusKey("janus_" + "0".repeat(48)), false, "accepted a key before one was generated");
  const plain = await key.generateJanusKey();
  for (const wrong of [undefined, null, "", "janus_", plain.slice(0, -1), plain + "0", plain.toUpperCase(), "mcp_" + plain.slice(6)]) {
    assert.equal(await key.verifyJanusKey(wrong), false, `accepted ${JSON.stringify(wrong)}`);
  }
});

test("a new key replaces the old one, and revoking leaves none", async () => {
  const first = await key.generateJanusKey();
  const second = await key.generateJanusKey();
  assert.notEqual(first, second);
  assert.equal(await key.verifyJanusKey(first), false, "the replaced key still opens the door");
  assert.equal(await key.verifyJanusKey(second), true);
  assert.equal((await key.janusKeyStatus()).configured, true);
  await key.revokeJanusKey();
  assert.equal(await key.verifyJanusKey(second), false, "a revoked key still opens the door");
  assert.equal((await key.janusKeyStatus()).configured, false);
});
