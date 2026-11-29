import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { atLeastRole, isRole, ROLES } from "@/lib/roles";

/**
 * JANUS IS ITS OWN PRINCIPAL — AND NOTHING ELSE.
 *
 * Before this, an AI client's writes were recorded under "the first admin":
 * whichever admin had the lowest id, active or not. The brain that works inside
 * Roveki needs a name of its own in the audit log, and notes and tasks need an
 * author, so Janus is a row in `users`. That is a sharp thing to add to a table
 * every permission check reads, so these tests pin what the row can NOT do:
 * sign in, pass a role check, be picked as "an admin", or turn up in a list of
 * people to assign work to.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let identity: typeof import("./identity");
let users: typeof import("@/lib/auth/users");

before(async () => {
  ({ pg } = await installTestDb());
  identity = await import("./identity");
  users = await import("@/lib/auth/users");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  identity.__resetJanusUserCache();
});

test("the Janus user is created once and found again", async () => {
  const first = await identity.ensureJanusUser();
  const second = await identity.ensureJanusUser();
  assert.equal(first, second);
  identity.__resetJanusUserCache(); // a second process would have no cache
  assert.equal(await identity.ensureJanusUser(), first);
  const { rows } = await pg.query<{ n: number }>(`select count(*)::int as n from users where role = 'agent'`);
  assert.equal(rows[0].n, 1, "exactly one agent row, however many times it is ensured");
  const u = await users.getUserById(first);
  assert.equal(u?.name, "Janus");
  assert.equal(u?.role, identity.AGENT_ROLE);
});

test("nobody can sign in as Janus", async () => {
  await identity.ensureJanusUser();
  for (const password of ["", "!", "janus", "password", identity.JANUS_EMAIL]) {
    assert.equal(await users.verifyLogin(identity.JANUS_EMAIL, password), null, `signed in with "${password}"`);
  }
});

test("the agent role passes no staff role check", () => {
  assert.equal(isRole(identity.AGENT_ROLE), false, "agent must not be one of the staff roles");
  for (const min of ROLES) {
    assert.equal(atLeastRole(identity.AGENT_ROLE, min), false, `agent passed the "${min}" check`);
  }
});

test("Janus is never 'the first admin', and never an assignable person", async () => {
  const janusId = await identity.ensureJanusUser();
  await users.createUser({ email: "boss@example.com", password: "correct horse battery", name: "Boss", role: "admin" });
  // The exact query the staff MCP door and the automation engine use to find a
  // system user. Janus was created FIRST, so by id it would win if it qualified.
  const { rows } = await pg.query<{ id: number }>(`select id from users where role = 'admin' order by id limit 1`);
  assert.notEqual(rows[0]?.id, janusId);
  const listed = await users.listUsers();
  assert.ok(!listed.some((u) => u.id === janusId), "listUsers() offered Janus as a person");
  assert.equal(await users.isActiveUser(janusId), false, "Janus must not validate as an assignee");
  assert.equal(await identity.isJanusUser(janusId), true);
  assert.equal(await identity.isJanusUser(rows[0].id), false);
});

test("the Janus row cannot be turned into a person", async () => {
  const janusId = await identity.ensureJanusUser();
  // Each of these is how an admin screen changes a user. None may touch Janus:
  // a role, a password or a staff MCP key would each make the row a way in.
  await assert.rejects(() => users.updateUser(janusId, { role: "admin", active: true }), /built in/);
  await assert.rejects(() => users.setPasswordById(janusId, "correct horse battery"), /built in/);
  await assert.rejects(() => users.generateMcpKey(janusId), /built in/);
  const u = await users.getUserById(janusId);
  assert.equal(u?.role, identity.AGENT_ROLE);
  assert.equal(u?.active, false);
  assert.equal(u?.mcpKey, null);
  assert.equal(await users.verifyLogin(identity.JANUS_EMAIL, "correct horse battery"), null);
});
