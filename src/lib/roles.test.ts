import { test } from "node:test";
import assert from "node:assert/strict";
import { atLeastRole, roleRank, isRole, roleLabel, roleCanSee, roleCanUseMcp } from "./roles";

test("roleRank orders the hierarchy admin > manager > sales > support", () => {
  assert.ok(roleRank("admin") > roleRank("manager"));
  assert.ok(roleRank("manager") > roleRank("sales"));
  assert.ok(roleRank("sales") > roleRank("support"));
  assert.equal(roleRank("nonsense"), 0);
  assert.equal(roleRank(""), 0);
});

test("atLeastRole gates by rank, inclusive of the threshold", () => {
  assert.equal(atLeastRole("admin", "manager"), true);
  assert.equal(atLeastRole("manager", "manager"), true);
  assert.equal(atLeastRole("sales", "manager"), false);
  assert.equal(atLeastRole("support", "sales"), false);
  // Admin-only items (Super Admin menu) require the admin role.
  assert.equal(atLeastRole("admin", "admin"), true);
  assert.equal(atLeastRole("manager", "admin"), false);
});

test("atLeastRole treats an undefined/unknown role as no access", () => {
  assert.equal(atLeastRole(undefined, "support"), false);
  assert.equal(atLeastRole("ghost", "support"), false);
});

test("isRole only accepts the known roles", () => {
  assert.equal(isRole("admin"), true);
  assert.equal(isRole("support"), true);
  assert.equal(isRole("owner"), false);
});

test("roleLabel falls back to the raw value for unknown roles", () => {
  assert.equal(roleLabel("admin"), "Super Admin");
  assert.equal(roleLabel("crm"), "CRM");
  assert.equal(roleLabel("mystery"), "mystery");
});

test("roleCanUseMcp: admin always allowed; defaults limit MCP to admin+manager; overrides win", () => {
  // Defaults (no overrides): admin + manager on, the rest off.
  assert.equal(roleCanUseMcp("admin"), true);
  assert.equal(roleCanUseMcp("manager"), true);
  assert.equal(roleCanUseMcp("sales"), false);
  assert.equal(roleCanUseMcp("crm"), false);
  assert.equal(roleCanUseMcp("support"), false);
  // Admin can never be locked out, even by an override.
  assert.equal(roleCanUseMcp("admin", { admin: false }), true);
  // Overrides win for non-admin roles, both directions.
  assert.equal(roleCanUseMcp("sales", { sales: true }), true);
  assert.equal(roleCanUseMcp("manager", { manager: false }), false);
  // Unknown/undefined role → no access.
  assert.equal(roleCanUseMcp(undefined), false);
  assert.equal(roleCanUseMcp("ghost"), false);
});

test("roleCanSee: CRM role is commerce-blind; admin always sees everything", () => {
  // CRM keeps the CRM/marketing sections but not the store analytics.
  assert.equal(roleCanSee("crm", "crm"), true);
  assert.equal(roleCanSee("crm", "marketing"), true);
  assert.equal(roleCanSee("crm", "analytics"), false);
  assert.equal(roleCanSee("crm", "system"), false);
  // Admin is always allowed, even against an override that tries to hide a section.
  assert.equal(roleCanSee("admin", "analytics", { admin: { analytics: false } }), true);
  // A stored override wins over the default for non-admin roles.
  assert.equal(roleCanSee("crm", "analytics", { crm: { analytics: true } }), true);
  assert.equal(roleCanSee("sales", "system", { sales: { system: true } }), true);
});
