/**
 * Staff user accounts + password hashing. Server-only (uses node:crypto + DB).
 * Passwords are scrypt-hashed (no external dependency).
 */
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { eq, and, ne, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { users, orgMembers, DEFAULT_ORG_ID, type User, type NewUser } from "@/db/schema";

import type { Role } from "../roles";
export { type Role, ROLES, isRole, ROLE_META, roleRank, atLeastRole, roleLabel } from "../roles";

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

const KEYLEN = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, KEYLEN);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function createUser(input: {
  email: string;
  password: string;
  name?: string | null;
  role?: Role;
}): Promise<User> {
  const db = await getDb();
  const role = input.role ?? "sales";
  const row: NewUser = {
    email: input.email.trim(),
    emailNormalized: normalizeEmail(input.email),
    passwordHash: hashPassword(input.password),
    name: input.name ?? null,
    role,
    // Vestigial (the multi-tenant pivot was superseded 2026-08-01 — the app is
    // single-tenant). Nothing reads this flag; authorization is `role`. Kept as
    // a written column rather than dropped so the row shape stays stable for
    // backup/restore, which enumerates columns from the live schema.
    isPlatformAdmin: role === "admin",
  };
  const [created] = await db.insert(users).values(row).returning();
  // The app is single-tenant: there is exactly one org, always DEFAULT_ORG_ID.
  // This row is written for referential tidiness and read by nothing — a user's
  // permissions come from users.role. No provisioning UI is coming.
  await db
    .insert(orgMembers)
    .values({ userId: created.id, orgId: DEFAULT_ORG_ID, role })
    .onConflictDoNothing();
  return created;
}

export async function getUserByEmail(email: string): Promise<User | null> {
  const db = await getDb();
  const [u] = await db
    .select()
    .from(users)
    .where(eq(users.emailNormalized, normalizeEmail(email)))
    .limit(1);
  return u ?? null;
}

export async function getUserById(id: number): Promise<User | null> {
  const db = await getDb();
  const [u] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return u ?? null;
}

/** Returns the user on valid email+password (and active), else null. */
export async function verifyLogin(email: string, password: string): Promise<User | null> {
  const u = await getUserByEmail(email);
  if (!u || !u.active) return null;
  if (!verifyPassword(password, u.passwordHash)) return null;
  return u;
}

export async function recordLogin(id: number): Promise<void> {
  const db = await getDb();
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, id));
}

/** The people who use the app. Janus has a row in this table (it needs to be
 * the author of the notes and tasks it writes — see @/lib/janus/identity) but it
 * is not a person: it must never be offered as an owner or assignee, shown in
 * the user list, or counted as staff. So it is left out here, at the source,
 * rather than filtered by each of this function's callers. */
export async function listUsers(): Promise<User[]> {
  const db = await getDb();
  return db.select().from(users).where(ne(users.role, "agent")).orderBy(users.createdAt);
}

/** True when `id` is a real, active user — for validating assignee/owner ids
 * that arrive from a request body before persisting them. */
export async function isActiveUser(id: number): Promise<boolean> {
  if (!Number.isInteger(id)) return false;
  const db = await getDb();
  const [row] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, id), eq(users.active, true))).limit(1);
  return !!row;
}

/**
 * Janus has a row in `users` so the notes and tasks it writes have an author
 * (@/lib/janus/identity). It is not a person, and the things that make a row a
 * person — a role, a password, a staff MCP key — must never be given to it:
 * each would turn the brain's own identity into a way to sign in. The row is
 * hidden from every user screen; this is the guarantee that does not depend on
 * that.
 */
async function assertNotAgent(id: number): Promise<void> {
  const db = await getDb();
  const [row] = await db.select({ role: users.role }).from(users).where(eq(users.id, id)).limit(1);
  if (row?.role === "agent") throw new Error("Janus is built in and cannot be edited as a user.");
}

export async function updateUser(
  id: number,
  fields: { name?: string | null; email?: string; role?: Role; active?: boolean },
): Promise<User | null> {
  await assertNotAgent(id);
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (fields.name !== undefined) set.name = fields.name;
  if (fields.email !== undefined) {
    // Keep the login key in lockstep — emailNormalized is what verifyLogin and
    // the uniqueness index match on; updating only `email` would strand the user
    // on their old sign-in address.
    set.email = fields.email.trim();
    set.emailNormalized = normalizeEmail(fields.email);
  }
  if (fields.role !== undefined) set.role = fields.role;
  if (fields.active !== undefined) set.active = fields.active;
  // Deactivating or changing a role must invalidate the user's outstanding
  // session cookies (they carry the old role/active state for up to 30 days).
  if (fields.active === false || fields.role !== undefined) {
    set.sessionVersion = sql`${users.sessionVersion} + 1`;
  }
  const db = await getDb();
  const [u] = await db.update(users).set(set).where(eq(users.id, id)).returning();
  return u ?? null;
}

export async function setPasswordById(id: number, newPassword: string): Promise<void> {
  await assertNotAgent(id);
  const db = await getDb();
  await db
    .update(users)
    // Changing the password invalidates every existing session (incl. an admin
    // reset after a compromise). The caller re-issues the cookie if it's a
    // self-service change so the acting user isn't logged out of THIS session.
    .set({ passwordHash: hashPassword(newPassword), sessionVersion: sql`${users.sessionVersion} + 1`, updatedAt: new Date() })
    .where(eq(users.id, id));
}

/** Invalidate every outstanding session for a user (bumps the token version).
 * Returns the new version so a caller can re-issue the current session cookie. */
export async function bumpSessionVersion(id: number): Promise<number> {
  const db = await getDb();
  const [u] = await db
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1`, updatedAt: new Date() })
    .where(eq(users.id, id))
    .returning({ v: users.sessionVersion });
  return u?.v ?? 0;
}

/** Returns false if the current password doesn't match. */
export async function changeOwnPassword(
  id: number,
  current: string,
  next: string,
): Promise<boolean> {
  const u = await getUserById(id);
  if (!u || !verifyPassword(current, u.passwordHash)) return false;
  await setPasswordById(id, next);
  return true;
}

/* ------------------------- Personal MCP access keys ------------------------- */

/** Generate (or rotate) the user's personal MCP bearer token. Returns the full
 * key — shown once in the UI; afterwards only the masked tail is displayed. */
export async function generateMcpKey(userId: number): Promise<string> {
  await assertNotAgent(userId);
  const key = `mcp_${randomBytes(24).toString("hex")}`;
  const db = await getDb();
  await db.update(users).set({ mcpKey: key, updatedAt: new Date() }).where(eq(users.id, userId));
  return key;
}

export async function revokeMcpKey(userId: number): Promise<void> {
  const db = await getDb();
  await db.update(users).set({ mcpKey: null, updatedAt: new Date() }).where(eq(users.id, userId));
}

/** Resolve an MCP bearer to its (active) owner — used by the MCP server auth.
 * Stamps mcpKeyLastUsedAt (at most every 5 minutes, best-effort) so the owner
 * can see on Settings → MCP that their client really is connecting. */
export async function getUserByMcpKey(key: string): Promise<User | null> {
  if (!key.startsWith("mcp_")) return null;
  const db = await getDb();
  const [u] = await db.select().from(users).where(eq(users.mcpKey, key)).limit(1);
  if (!u || !u.active) return null;
  try {
    await db
      .update(users)
      .set({ mcpKeyLastUsedAt: new Date() })
      .where(
        and(
          eq(users.id, u.id),
          sql`(${users.mcpKeyLastUsedAt} is null or ${users.mcpKeyLastUsedAt} < now() - interval '5 minutes')`,
        ),
      );
  } catch {
    /* liveness stamp is best-effort — never fail auth over it */
  }
  return u;
}
