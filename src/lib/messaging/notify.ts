/**
 * In-app notifications (top-bar bell). `notify()` fans one event out to a set
 * of users; emitters MUST wrap calls in try/catch (or use `notifySafe`) so a
 * failed notification never breaks the action that produced it.
 */
import { and, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { notifications, users, type NotificationRow } from "@/db/schema";
import { sendStaffPush } from "@/lib/push";

/** Of the given users: those who are ACTIVE and haven't turned browser
 * notifications off (users.preferences.webPushEnabled — absent/true → included;
 * only an explicit false opts out). One query, so the notify() fan-out stays
 * cheap; returns both lists so the caller can gate the bell row too. */
async function notifiable(ids: number[]): Promise<{ active: number[]; push: number[] }> {
  const db = await getDb();
  const rows = await db
    .select({ id: users.id, active: users.active, p: users.preferences })
    .from(users)
    .where(inArray(users.id, ids));
  const active = rows.filter((r) => r.active).map((r) => r.id);
  const push = rows
    .filter((r) => r.active && (r.p as { webPushEnabled?: boolean } | null)?.webPushEnabled !== false)
    .map((r) => r.id);
  return { active, push };
}

export interface NotifyInput {
  type: string; // task_assigned | inbound_message | deal_stage | approval_pending | ...
  title: string;
  body?: string | null;
  href?: string | null;
  /**
   * The customer this notification is ABOUT, when there is one.
   *
   * Set it whenever the title, body or href carries their name, words or
   * address — which is most customer-facing notifications ("New email from Jane
   * Doe" plus 140 characters of what she wrote). It is what makes the row
   * reachable by GDPR erasure and by a subject-access export; without it the
   * table is invisible to both, because every sweep keys on customer_key.
   *
   * Omit it for notifications about nobody (a backup finished, an approval is
   * waiting). When absent it is derived from an `/contacts/<key>` href, so
   * existing emitters are covered without touching each one.
   */
  about?: string | null;
}

/**
 * The customer key an `/contacts/<key>` href points at, or null.
 *
 * A fallback for emitters that haven't been given an explicit `about`: the href
 * already carried the percent-encoded address, so the information was there —
 * nothing was reading it.
 */
export function customerKeyFromHref(href: string | null | undefined): string | null {
  if (!href) return null;
  const m = /^\/contacts\/([^/?#]+)/.exec(href);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]).toLowerCase() || null;
  } catch {
    // A malformed escape sequence must not take down the notification.
    return null;
  }
}

/** Bulk insert one notification row per (deduped) user. No-op on empty input.
 * Also fans out to each user's subscribed devices as a Web Push (best-effort —
 * the bell row is the source of truth; a push failure never fails the notify). */
export async function notify(userIds: number[], input: NotifyInput): Promise<void> {
  const requested = [...new Set(userIds)].filter((id) => Number.isInteger(id) && id > 0);
  if (requested.length === 0) return;
  // DEACTIVATED USERS GET NOTHING. Deactivation doesn't reassign customer
  // ownership or delete their push subscriptions, so an offboarded rep stayed the
  // resolved owner and kept receiving customer PII ("New email from …" + the
  // first 140 chars) on their personal phone. Shape validation (id > 0) was the
  // only filter here; `isActiveUser` existed but was used solely to validate
  // assignees on request bodies, never on this fan-out.
  const { active: ids, push: pushIds } = await notifiable(requested);
  if (ids.length === 0) return;
  const db = await getDb();
  // Stamp who this is about, so erasure and subject-access can find it. Derived
  // from the href when the emitter didn't say — see NotifyInput.about.
  const about = input.about?.trim().toLowerCase() || customerKeyFromHref(input.href);
  await db.insert(notifications).values(
    ids.map((userId) => ({
      userId,
      type: input.type,
      title: input.title,
      body: input.body ?? null,
      href: input.href ?? null,
      customerKey: about,
    })),
  );
  try {
    if (pushIds.length > 0) {
      await sendStaffPush(pushIds, {
        title: input.title,
        body: input.body ?? undefined,
        url: input.href ?? "/dashboard",
        tag: input.type,
      });
    }
  } catch (err) {
    console.error("[notify] staff push failed:", err);
  }
}

/** notify() that swallows (and logs) errors — safe to call inline from emitters. */
export async function notifySafe(userIds: number[], input: NotifyInput): Promise<void> {
  try {
    await notify(userIds, input);
  } catch (err) {
    console.error("[notify] failed:", err);
  }
}

/**
 * How long a bell notification is kept.
 *
 * They are a transient signal — the bell shows the last handful and the work
 * itself lives in the inbox, the task or the deal. But the ROWS were kept
 * forever, and they carry real customer PII: a name in the title, 140 characters
 * of what someone wrote in the body, their address in the href. Two years of
 * "New email from …" is a personal-data store nobody intended to run, and it is
 * indefinite retention of content the subject never expected to be filed.
 *
 * 180 days is well past the point one is useful and short enough that the table
 * stops accumulating.
 */
export const NOTIFICATION_RETENTION_DAYS = 180;

/** Drop notifications past their retention window. Called from the daily cron. */
export async function purgeOldNotifications(): Promise<number> {
  const db = await getDb();
  const cutoff = new Date(Date.now() - NOTIFICATION_RETENTION_DAYS * 86_400_000);
  const rows = await db
    .delete(notifications)
    .where(lt(notifications.createdAt, cutoff))
    .returning({ id: notifications.id });
  if (rows.length) {
    console.warn(`[notify] purged ${rows.length} notification(s) older than ${NOTIFICATION_RETENTION_DAYS}d`);
  }
  return rows.length;
}

export async function listNotifications(
  userId: number,
  opts: { unreadOnly?: boolean; limit?: number } = {},
): Promise<NotificationRow[]> {
  const limit = Math.min(Math.max(opts.limit ?? 10, 1), 50);
  const db = await getDb();
  const where = opts.unreadOnly
    ? and(eq(notifications.userId, userId), isNull(notifications.readAt))
    : eq(notifications.userId, userId);
  return db.select().from(notifications).where(where).orderBy(desc(notifications.createdAt), desc(notifications.id)).limit(limit);
}

export async function unreadCount(userId: number): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return row?.n ?? 0;
}

/** Mark specific ids (scoped to the user) or all of the user's unread as read. */
export async function markRead(userId: number, ids: number[] | "all"): Promise<void> {
  const db = await getDb();
  if (ids === "all") {
    await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
    return;
  }
  const clean = ids.filter((id) => Number.isInteger(id) && id > 0);
  if (clean.length === 0) return;
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt), inArray(notifications.id, clean)));
}

/** Delete specific notifications (scoped to the user) or all of them. */
export async function deleteNotifications(userId: number, ids: number[] | "all"): Promise<void> {
  const db = await getDb();
  if (ids === "all") {
    await db.delete(notifications).where(eq(notifications.userId, userId));
    return;
  }
  const clean = [...new Set(ids)].filter((id) => Number.isInteger(id) && id > 0);
  if (clean.length === 0) return;
  await db.delete(notifications).where(and(eq(notifications.userId, userId), inArray(notifications.id, clean)));
}
