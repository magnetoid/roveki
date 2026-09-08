/** Self-hosted Web Push (VAPID). Subscriptions are captured from the website
 * snippet; sends fan out from the CRM and prune dead endpoints (404/410). */
import webpush from "web-push";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, getClient } from "@/db";
import { pushSubscriptions, pushLog, staffPushSubscriptions, users, type PushLogRow } from "@/db/schema";
import { getPushConfig, isSimulationMode } from "@/lib/settings";

export interface PushPayload {
  title: string;
  body?: string;
  url?: string;
  icon?: string;
  tag?: string;
}

/** Generate a fresh VAPID keypair (run once, then store in settings). */
export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  return webpush.generateVAPIDKeys();
}

/** Load VAPID details into web-push. Returns false when not configured. */
async function configure(): Promise<boolean> {
  const cfg = await getPushConfig();
  if (!cfg.configured || !cfg.publicKey || !cfg.privateKey) return false;
  // web-push requires the VAPID subject to be a mailto: or https: URL — a bare
  // email throws and would break EVERY send. Fall back to a safe default.
  const subject = /^(mailto:|https:\/\/)/.test(cfg.subject ?? "") ? cfg.subject : "mailto:webpush@localhost";
  webpush.setVapidDetails(subject, cfg.publicKey, cfg.privateKey);
  return true;
}

export interface SaveSubInput {
  endpoint: string;
  p256dh: string;
  auth: string;
  visitorId?: string | null;
  userAgent?: string | null;
}

/**
 * A subscription is NEVER linked to a customer from this path, and the email in
 * the request is not trusted.
 *
 * `/api/push/subscribe` is public and cross-origin by necessity (the snippet
 * runs on white-label customer sites, so no Origin allow-list is possible) and
 * it authenticates nobody. Anything in its body is a claim by whoever sent it.
 * Binding `customer_key` from that claim gave an anonymous caller two things:
 *
 *  - an existence oracle, because the response said whether the address matched
 *    a customer — enumerable at 30 addresses per IP per ten minutes; and
 *  - far worse, the ability to attach THEIR OWN browser endpoint to somebody
 *    else's email, after which any push aimed at that customer
 *    (`sendPush({type:'customer'})`) would be delivered to the attacker.
 *
 * There is no fix that keeps the linking: identity cannot be established on an
 * unauthenticated endpoint, and every "corroboration" available here (a visitor
 * id, a prior tracking event) is posted by the same untrusted caller. So the
 * subscription is stored anonymously and customer targeting simply has nobody
 * to send to until a verified path exists. Nothing is lost today — the feature
 * has never been used: production holds 0 subscriptions and 0 sends.
 *
 * `sendPush({type:'all'})` and segment targeting are unaffected for anonymous
 * subscribers, which is what the website snippet is actually for.
 */
/** Upsert a subscription (idempotent on endpoint). Always anonymous — see above. */
export async function saveSubscription(input: SaveSubInput): Promise<void> {
  const db = await getDb();
  await db
    .insert(pushSubscriptions)
    .values({
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      visitorId: input.visitorId ?? null,
      userAgent: input.userAgent ?? null,
      lastSeenAt: new Date(),
    })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: {
        p256dh: input.p256dh,
        auth: input.auth,
        visitorId: input.visitorId ?? null,
        // customerKey is deliberately absent: an unauthenticated caller must not
        // be able to set OR clear another person's link.
        userAgent: input.userAgent ?? null,
        failures: 0,
        lastSeenAt: new Date(),
      },
    });
}

/**
 * Delete a public web-push subscription, requiring the caller to prove ownership
 * with the subscription's `auth` secret — only the subscriber's own browser holds
 * it. Without this, an unauthenticated caller who merely learns an endpoint could
 * unsubscribe someone else (mass opt-out DoS). Returns whether a row was removed.
 */
export async function deleteSubscription(endpoint: string, auth: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.auth, auth)))
    .returning({ endpoint: pushSubscriptions.endpoint });
  return rows.length > 0;
}

interface SubRow {
  endpoint: string;
  p256dh: string;
  auth: string;
}

async function sendOne(sub: SubRow, payload: string): Promise<{ ok: boolean; gone: boolean }> {
  // Simulation mode: pretend the push succeeded without contacting the push service.
  if (await isSimulationMode()) return { ok: true, gone: false };
  try {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload);
    return { ok: true, gone: false };
  } catch (e) {
    const code = (e as { statusCode?: number }).statusCode;
    return { ok: false, gone: code === 404 || code === 410 };
  }
}

async function fanOut(subs: SubRow[], payload: PushPayload): Promise<{ sent: number; failed: number }> {
  const body = JSON.stringify(payload);
  let sent = 0;
  let failed = 0;
  const dead: string[] = [];
  const CHUNK = 20;
  for (let i = 0; i < subs.length; i += CHUNK) {
    const batch = subs.slice(i, i + CHUNK);
    const results = await Promise.all(batch.map((s) => sendOne(s, body)));
    results.forEach((r, j) => {
      if (r.ok) sent++;
      else {
        failed++;
        if (r.gone) dead.push(batch[j].endpoint);
      }
    });
  }
  if (dead.length) {
    const db = await getDb();
    for (const ep of dead) await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, ep));
  }
  return { sent, failed };
}

async function subsByQuery(sql: string, params: unknown[]): Promise<SubRow[]> {
  const { rows } = await getClient().query(sql, params);
  return rows as unknown as SubRow[];
}

export type PushTarget =
  | { type: "all" }
  | { type: "customer"; customerKey: string }
  | { type: "segment"; segmentId: number };

export interface SendResult {
  sent: number;
  failed: number;
  subscribers: number;
}

/** Send a push to a target audience, logging the result and pruning dead endpoints. */
export async function sendPush(target: PushTarget, payload: PushPayload, userId?: number): Promise<SendResult> {
  if (!(await configure())) throw new Error("Push is not configured — generate VAPID keys first.");
  if (!payload.title?.trim()) throw new Error("A title is required");

  // Honour the global "Do not contact" kill-switch on push too (web push is a
  // marketing channel like any other). A NULL customer_key is an anonymous
  // browser opt-in with no contact record, so it can't be do-not-contact and is
  // kept. Filtered in SQL so a do-not-contact customer is never even fanned out.
  const notDnc = `(s.customer_key is null or not exists (
       select 1 from customer_tags t where t.customer_key = s.customer_key and t.tag = 'Do not contact'))`;

  let subs: SubRow[] = [];
  let targetLabel = "all";
  if (target.type === "all") {
    subs = await subsByQuery(`select s.endpoint, s.p256dh, s.auth from push_subscriptions s where ${notDnc}`, []);
  } else if (target.type === "customer") {
    subs = await subsByQuery(
      `select s.endpoint, s.p256dh, s.auth from push_subscriptions s where s.customer_key = $1 and ${notDnc}`,
      [target.customerKey],
    );
    targetLabel = `customer:${target.customerKey}`;
  } else {
    subs = await subsByQuery(
      `select s.endpoint, s.p256dh, s.auth
         from push_subscriptions s
         join segment_members m on m.customer_key = s.customer_key
        where m.segment_id = $1 and ${notDnc}`,
      [target.segmentId],
    );
    targetLabel = `segment:${target.segmentId}`;
  }

  const { sent, failed } = await fanOut(subs, payload);

  const db = await getDb();
  await db.insert(pushLog).values({
    title: payload.title,
    body: payload.body ?? null,
    url: payload.url ?? null,
    target: targetLabel,
    sent,
    failed,
    createdBy: userId ?? null,
  });

  return { sent, failed, subscribers: subs.length };
}

/* ------------------------------------------------------------------ */
/* Staff push — the CRM (as a PWA) notifying its OWN users             */
/* ------------------------------------------------------------------ */

export interface StaffSubInput {
  userId: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
}

/** Upsert a staff device subscription. A browser profile belongs to whoever is
 * signed in — on conflict the endpoint is re-assigned to the current user. */
export async function saveStaffSubscription(input: StaffSubInput): Promise<void> {
  const db = await getDb();
  await db
    .insert(staffPushSubscriptions)
    .values({
      userId: input.userId,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      userAgent: input.userAgent ?? null,
      lastSeenAt: new Date(),
    })
    .onConflictDoUpdate({
      target: staffPushSubscriptions.endpoint,
      set: {
        userId: input.userId,
        p256dh: input.p256dh,
        auth: input.auth,
        userAgent: input.userAgent ?? null,
        lastSeenAt: new Date(),
      },
    });
}

export async function deleteStaffSubscription(userId: number, endpoint: string): Promise<void> {
  const db = await getDb();
  await db
    .delete(staffPushSubscriptions)
    .where(eq(staffPushSubscriptions.endpoint, endpoint));
  void userId; // endpoint is globally unique; the session gate authorizes the call
}

/** Push to specific staff users' devices. Quietly a no-op when VAPID keys are
 * missing or nobody subscribed — callers never need to check first. */
export async function sendStaffPush(userIds: number[], payload: PushPayload): Promise<{ sent: number }> {
  const ids = [...new Set(userIds)].filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length || !(await configure())) return { sent: 0 };
  const db = await getDb();
  // Join users and require ACTIVE. Deactivating someone leaves their rows in
  // staff_push_subscriptions, so without this an offboarded employee's phone keeps
  // buzzing with customer PII. notify() filters too; this is the backstop for any
  // direct caller.
  const subs = await db
    .select({ endpoint: staffPushSubscriptions.endpoint, p256dh: staffPushSubscriptions.p256dh, auth: staffPushSubscriptions.auth })
    .from(staffPushSubscriptions)
    .innerJoin(users, eq(users.id, staffPushSubscriptions.userId))
    .where(and(inArray(staffPushSubscriptions.userId, ids), eq(users.active, true)));
  if (!subs.length) return { sent: 0 };

  const body = JSON.stringify(payload);
  let sent = 0;
  const dead: string[] = [];
  const results = await Promise.all(subs.map((s) => sendOne(s, body)));
  results.forEach((r, i) => {
    if (r.ok) sent++;
    else if (r.gone) dead.push(subs[i].endpoint);
  });
  if (dead.length) {
    await db.delete(staffPushSubscriptions).where(inArray(staffPushSubscriptions.endpoint, dead));
  }
  return { sent };
}

export async function pushStats(): Promise<{ subscribers: number; linked: number }> {
  const { rows } = await getClient().query(
    "select count(*)::int as subscribers, count(customer_key)::int as linked from push_subscriptions",
    [],
  );
  return { subscribers: Number(rows[0]?.subscribers ?? 0), linked: Number(rows[0]?.linked ?? 0) };
}

export async function recentPushSends(limit = 10): Promise<PushLogRow[]> {
  const db = await getDb();
  return db.select().from(pushLog).orderBy(desc(pushLog.createdAt)).limit(limit);
}
