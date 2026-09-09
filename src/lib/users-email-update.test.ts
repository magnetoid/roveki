import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Admin email editing (Super Admin → Users → Edit): the sign-in key is
 * emailNormalized, so an email change must update BOTH columns — updating only
 * `email` would leave the user logging in with their old address forever.
 * Email changes alone must NOT log the user out (no sessionVersion bump);
 * role changes must (existing behavior, regression-guarded here).
 */
let mod: typeof import("./auth/users");

before(async () => {
  // Install the shared real-migration fixture (every table exists) BEFORE
  // importing the module under test — users.ts captures the __rovekiDb holder.
  await installTestDb();
  mod = await import("./auth/users");
});

beforeEach(resetTestDb);

after(teardownTestDb);

test("changing the email keeps the login key in lockstep", async () => {
  const u = await mod.createUser({ email: "Old@Example.com", password: "password1", role: "sales" });

  const updated = await mod.updateUser(u.id, { email: "  New@Example.COM " });
  assert.ok(updated);
  assert.equal(updated.email, "New@Example.COM");
  assert.equal(updated.emailNormalized, "new@example.com");

  // Login resolves by the NEW address (any casing), and no longer by the old one.
  assert.equal((await mod.getUserByEmail("new@EXAMPLE.com"))?.id, u.id);
  assert.equal(await mod.getUserByEmail("old@example.com"), null);
  assert.equal((await mod.verifyLogin("new@example.com", "password1"))?.id, u.id);
});

test("an email change alone keeps sessions; a role change ends them", async () => {
  const u = await mod.createUser({ email: "keep@example.com", password: "password1", role: "sales" });
  assert.equal(u.sessionVersion, 0);

  // Email-only change: the account holder stays signed in.
  const afterEmail = await mod.updateUser(u.id, { email: "keep2@example.com" });
  assert.equal(afterEmail?.sessionVersion, 0);

  // Role change: outstanding cookies carry the old role → must be invalidated.
  const afterRole = await mod.updateUser(u.id, { role: "manager" });
  assert.equal(afterRole?.sessionVersion, 1);
});
