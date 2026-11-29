/**
 * Who Janus is inside Roveki.
 *
 * Janus cannot tell Roveki which person it acts for: it holds one key on one
 * connection for everything it does. So it acts as itself, and "itself" needs to
 * be something the rest of the app can name — notes and tasks require an author,
 * and the audit log should say "Janus", not borrow an admin's name.
 *
 * That makes Janus a row in `users`, and a row there is read by every
 * permission check. Three things keep it inert as a person:
 *
 *  - role `agent`, which is not one of the staff roles: every `atLeastRole` and
 *    every `role = 'admin'` / `role in (…)` query misses it;
 *  - a password hash that cannot verify (it has no salt separator), and an
 *    address on a reserved domain no mail can reach;
 *  - `active: false`, so it validates as nobody's assignee and receives no
 *    notification, digest or push. "Inactive" here means "not a person who can
 *    sign in or be sent things" — Janus's own door does not consult it.
 *
 * identity.test.ts pins each of those.
 */
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";

/** Not in `ROLES` on purpose — see above. */
export const AGENT_ROLE = "agent";
/** `.invalid` is reserved (RFC 2606): it can never resolve or receive mail. */
export const JANUS_EMAIL = "janus@agent.roveki.invalid";
export const JANUS_NAME = "Janus";
/** No ":" — verifyPassword() needs "<salt>:<hash>" and returns false without it. */
const NO_LOGIN = "!";

let cachedId: number | null = null;

/** Test hook: forget the cached id (a fresh database has a different one). */
export function __resetJanusUserCache(): void {
  cachedId = null;
}

/** The Janus user's id, creating the row the first time it is needed. Safe to
 * call concurrently: the unique email index decides a race, and the loser reads
 * the winner's row. */
export async function ensureJanusUser(): Promise<number> {
  if (cachedId != null) return cachedId;
  const db = await getDb();
  await db
    .insert(users)
    .values({
      email: JANUS_EMAIL,
      emailNormalized: JANUS_EMAIL,
      passwordHash: NO_LOGIN,
      name: JANUS_NAME,
      role: AGENT_ROLE,
      active: false,
    })
    .onConflictDoNothing();
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.emailNormalized, JANUS_EMAIL), eq(users.role, AGENT_ROLE)))
    .limit(1);
  if (!row) throw new Error("could not create the Janus user");
  cachedId = row.id;
  return row.id;
}

/** Is this user id Janus? For screens that label its work, and for routes that
 * must refuse to edit the row. */
export async function isJanusUser(id: number): Promise<boolean> {
  if (!Number.isInteger(id)) return false;
  if (cachedId != null) return cachedId === id;
  const db = await getDb();
  const [row] = await db.select({ role: users.role }).from(users).where(eq(users.id, id)).limit(1);
  return row?.role === AGENT_ROLE;
}
