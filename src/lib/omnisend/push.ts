import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  segments,
  segmentMembers,
  customerMetrics,
  omnisendPushState,
  omnisendPushLog,
} from "@/db/schema";
import { isOmnisendConfigured, isOmnisendWriteEnabled } from "@/lib/settings";
import { canContact } from "@/lib/messaging/consent";
import { withDbLock } from "@/lib/db-lock";
import { omnisendFetch, OmnisendError } from "./client";

const THROTTLE_MS = 160; // ~375 req/min, under Omnisend's ~400/min limit
// A large segment push runs at ~160ms/member, so the per-segment lock needs a
// generous TTL; it releases as soon as the run finishes (a stuck run self-expires).
const PUSH_LOCK_TTL_S = 900;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Member {
  customerKey: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  rfmSegment: string | null;
  rfmScore: string | null;
  lifecycleStage: string | null;
  frequencyBand: string | null;
  ordersCount: number;
  totalSpent: string | null;
  clv: string | null;
  recencyDays: number | null;
  medianInterpurchaseDays: string | null;
  predictedNextOrderAt: Date | null;
  reorderStatus: string | null;
  cohortMonth: string | null;
}

export interface PushResult {
  segmentId: number;
  tag: string;
  dryRun: boolean;
  members: number;
  toAdd: number;
  toRemove: number;
  toRefresh: number;
  tagsAdded: number;
  tagsRemoved: number;
  propertiesUpdated: number;
  eventsSent: number;
  failed: number;
  error?: string;
  /** True when this run was skipped because another push for the same segment
   * was already in progress (the per-segment lock was held). */
  skipped?: boolean;
}

/** Namespaced custom properties written to each Omnisend contact. */
function propertiesFor(m: Member): Record<string, unknown> {
  const props: Record<string, unknown> = {
    roveki_rfm_segment: m.rfmSegment,
    roveki_rfm_score: m.rfmScore,
    roveki_lifecycle_stage: m.lifecycleStage,
    roveki_frequency_band: m.frequencyBand,
    roveki_orders_count: m.ordersCount,
    roveki_total_spent_ex_vat: m.totalSpent != null ? Number(m.totalSpent) : null,
    roveki_clv_ex_vat: m.clv != null ? Number(m.clv) : null,
    roveki_recency_days: m.recencyDays,
    roveki_avg_interval_days: m.medianInterpurchaseDays != null ? Number(m.medianInterpurchaseDays) : null,
    roveki_predicted_next_order: m.predictedNextOrderAt
      ? new Date(m.predictedNextOrderAt).toISOString()
      : null,
    roveki_reorder_status: m.reorderStatus,
    roveki_cohort_month: m.cohortMonth,
  };
  // Drop null/undefined so we never wipe unrelated data.
  for (const k of Object.keys(props)) if (props[k] == null) delete props[k];
  return props;
}

/** Stable signature of exactly what a member's upsertContact would send (tag,
 * name, and custom properties when enabled). propertiesFor builds its keys in a
 * fixed order, so JSON.stringify is deterministic. A scheduled refresh skips
 * members whose signature matches the one stored at last push. Tag included so a
 * tag rename re-pushes everyone (they need the new tag). */
export function memberSignature(m: Member, tag: string, includeProps: boolean): string {
  const payload = {
    tag,
    firstName: m.firstName ?? null,
    lastName: m.lastName ?? null,
    props: includeProps ? propertiesFor(m) : null,
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

/** Upsert a contact by email with a tag (+ optional properties). Returns contactID. */
async function upsertContact(
  m: Member,
  tag: string,
  includeProps: boolean,
): Promise<string | null> {
  const email = m.email ?? m.customerKey;
  // Note: no `channels`/consent — we never change subscription status here.
  const body: Record<string, unknown> = {
    identifiers: [{ type: "email", id: email }],
    tags: [tag],
  };
  if (m.firstName) body.firstName = m.firstName;
  if (m.lastName) body.lastName = m.lastName;
  if (includeProps) body.customProperties = propertiesFor(m);

  const res = await omnisendFetch<{ contactID?: string; id?: string }>("contacts", {
    method: "POST",
    body,
  });
  return res?.contactID ?? res?.id ?? null;
}

export async function batchRemoveTag(contactIds: string[], tag: string): Promise<number> {
  let removed = 0;
  for (let i = 0; i < contactIds.length; i += 100) {
    const chunk = contactIds.slice(i, i + 100);
    await omnisendFetch("contacts/tags", {
      method: "DELETE",
      body: { contactIDs: chunk, tags: [tag] },
    });
    removed += chunk.length;
    await sleep(THROTTLE_MS);
  }
  return removed;
}

/** Resolve the Omnisend contact ids for pushed-state rows, looking rows with a
 * NULL contactId up by email (audit S6: those leavers were silently dropped from
 * the tag removal, stranding the tag on them forever). `unresolved` collects
 * keys whose LOOKUP FAILED — their state rows must be kept so the next push
 * retries; a clean "no such contact" is droppable (nothing to untag). */
export async function resolveContactIds(
  rows: Array<{ customerKey: string; contactId: string | null }>,
): Promise<{ ids: string[]; unresolved: Set<string> }> {
  const ids: string[] = [];
  const unresolved = new Set<string>();
  const missing = rows.filter((r) => !r.contactId);
  // Prefer the contact's stored email (upsertContact identified by email ??
  // customerKey); for erased/manual contacts fall back to the key itself, which
  // is the normalized email for anything that was pushable in the first place.
  const emails = new Map<string, string>();
  if (missing.length) {
    const db = await getDb();
    for (const r of missing) {
      const [m] = await db
        .select({ email: customerMetrics.email })
        .from(customerMetrics)
        .where(eq(customerMetrics.customerKey, r.customerKey))
        .limit(1);
      emails.set(r.customerKey, m?.email ?? r.customerKey);
    }
  }
  for (const r of rows) {
    if (r.contactId) {
      ids.push(r.contactId);
      continue;
    }
    const email = emails.get(r.customerKey) ?? r.customerKey;
    if (!email.includes("@")) continue; // never had a pushable identity
    try {
      const res = await omnisendFetch<{ contacts?: Array<{ contactID?: string; id?: string }> }>("contacts", {
        query: { email },
      });
      const cid = res?.contacts?.[0]?.contactID ?? res?.contacts?.[0]?.id;
      if (cid) ids.push(cid);
      await sleep(THROTTLE_MS);
    } catch {
      unresolved.add(r.customerKey);
    }
  }
  return { ids, unresolved };
}

/** Best-effort custom event for automations. Failures don't fail the push. */
async function fireEvent(email: string, eventName: string): Promise<boolean> {
  try {
    await omnisendFetch("events", {
      method: "POST",
      body: { email, eventName },
      // No retries: POST /events isn't idempotent, so a re-send on a lost
      // response would re-fire the customer's automation.
      retries: 0,
    });
    return true;
  } catch {
    return false;
  }
}

async function loadMembers(segmentId: number): Promise<Member[]> {
  const db = await getDb();
  return db
    .select({
      customerKey: customerMetrics.customerKey,
      email: customerMetrics.email,
      firstName: customerMetrics.firstName,
      lastName: customerMetrics.lastName,
      rfmSegment: customerMetrics.rfmSegment,
      rfmScore: customerMetrics.rfmScore,
      lifecycleStage: customerMetrics.lifecycleStage,
      frequencyBand: customerMetrics.frequencyBand,
      ordersCount: customerMetrics.ordersCount,
      totalSpent: customerMetrics.totalSpent,
      clv: customerMetrics.clv,
      recencyDays: customerMetrics.recencyDays,
      medianInterpurchaseDays: customerMetrics.medianInterpurchaseDays,
      predictedNextOrderAt: customerMetrics.predictedNextOrderAt,
      reorderStatus: customerMetrics.reorderStatus,
      cohortMonth: customerMetrics.cohortMonth,
    })
    .from(segmentMembers)
    .innerJoin(customerMetrics, eq(customerMetrics.customerKey, segmentMembers.customerKey))
    .where(eq(segmentMembers.segmentId, segmentId));
}

export async function pushSegment(
  segmentId: number,
  opts: { dryRun?: boolean; trigger?: "manual" | "scheduled" } = {},
): Promise<PushResult> {
  const dryRun = opts.dryRun ?? false;
  const db = await getDb();
  const [seg] = await db.select().from(segments).where(eq(segments.id, segmentId));
  if (!seg) throw new Error(`Segment ${segmentId} not found`);

  const tag = seg.omnisendTag ?? `seg:${seg.slug}`;

  // Read members + push-state and classify into add/remove/refresh against the
  // CURRENT snapshot. For a real push this runs INSIDE the per-segment lock, so
  // two overlapping runs can't both classify a just-promoted member as "new".
  async function classify() {
    const members = await loadMembers(segmentId);
    const memberKeys = new Set(members.map((m) => m.customerKey));
    const pushed = await db.select().from(omnisendPushState).where(eq(omnisendPushState.segmentId, segmentId));
    const pushedKeys = new Set(pushed.map((p) => p.customerKey));
    const pushedHash = new Map(pushed.map((p) => [p.customerKey, p.propsHash]));

    const toAdd = members.filter((m) => !pushedKeys.has(m.customerKey));
    const toRemove = pushed.filter((p) => !memberKeys.has(p.customerKey));
    // Only refresh members whose pushed payload actually changed since last push —
    // re-POSTing every existing member on every scheduled run (with a 160ms sleep
    // each) is what blew the daily cron budget on a large segment. A member with no
    // stored hash (pushed before this optimization) refreshes once to backfill it.
    // The signature includes the tag, so this also covers props-OFF segments after
    // a tag rename — previously those members never received the new tag at all
    // (audit S6).
    const toRefresh = members.filter(
      (m) =>
        pushedKeys.has(m.customerKey) &&
        pushedHash.get(m.customerKey) !== memberSignature(m, tag, seg.pushProperties),
    );

    const result: PushResult = {
      segmentId,
      tag,
      dryRun,
      members: members.length,
      toAdd: toAdd.length,
      toRemove: toRemove.length,
      toRefresh: toRefresh.length,
      tagsAdded: 0,
      tagsRemoved: 0,
      propertiesUpdated: 0,
      eventsSent: 0,
      failed: 0,
    };
    return { pushed, toAdd, toRemove, toRefresh, result };
  }

  if (dryRun) {
    const { result } = await classify();
    await logPush(seg.id, seg.slug, result, "dry_run");
    return result;
  }

  if (!(await isOmnisendConfigured())) throw new OmnisendError("Omnisend is not configured");
  if (!(await isOmnisendWriteEnabled()))
    throw new OmnisendError("Omnisend write is disabled. Enable it in Settings → Connectors.");

  // Serialise per-segment across instances: a cron run and a manual click must
  // not both fire the (non-idempotent, retries:0) Omnisend event for the same
  // just-promoted member → duplicate automation send (2026-07-25 audit, P2). The
  // loser skips; the winning run already covers every current member.
  const outcome = await withDbLock(`omnisend-push:${segmentId}`, PUSH_LOCK_TTL_S, async () => {
    const { pushed, toAdd, toRemove, toRefresh, result } = await classify();
    try {
    // Tag changed since the last successful push (rename / slug change): strip
    // the OLD tag from everyone we've pushed, or they'd carry both forever
    // (audit S6). The refresh pass below re-tags current members with the new
    // tag (their signature embeds it, so all of them are due).
    const prevTag = seg.lastPushedTag;
    if (prevTag && prevTag !== tag && pushed.length) {
      const { ids } = await resolveContactIds(pushed);
      if (ids.length) result.tagsRemoved += await batchRemoveTag(ids, prevTag);
    }

    // Add tag (+ properties) to new members.
    for (const m of toAdd) {
      try {
        const cid = await upsertContact(m, tag, seg.pushProperties);
        const hash = memberSignature(m, tag, seg.pushProperties);
        await db
          .insert(omnisendPushState)
          .values({ segmentId, customerKey: m.customerKey, contactId: cid, pushedAt: new Date(), propsHash: hash })
          .onConflictDoUpdate({
            target: [omnisendPushState.segmentId, omnisendPushState.customerKey],
            set: { contactId: cid, pushedAt: new Date(), propsHash: hash },
          });
        result.tagsAdded += 1;
        if (seg.pushProperties) result.propertiesUpdated += 1;
        // A pushEvent fires an Omnisend custom event, which can TRIGGER an
        // automation that contacts the member — so respect the CRM's
        // do-not-contact / unsubscribe state first (Omnisend doesn't know it).
        // Tagging above is metadata (no contact); only the event is outreach
        // (audit #6).
        if (seg.pushEvent && m.email) {
          const gate = await canContact(m.customerKey, "email");
          if (gate.ok && (await fireEvent(m.email, seg.pushEvent))) result.eventsSent += 1;
        }
      } catch {
        result.failed += 1;
      }
      await sleep(THROTTLE_MS);
    }

    // Refresh existing members whose payload (or tag) changed.
    for (const m of toRefresh) {
      try {
        const cid = await upsertContact(m, tag, seg.pushProperties);
        await db
          .update(omnisendPushState)
          .set({
            ...(cid ? { contactId: cid } : {}),
            pushedAt: new Date(),
            propsHash: memberSignature(m, tag, seg.pushProperties),
          })
          .where(
            and(eq(omnisendPushState.segmentId, segmentId), eq(omnisendPushState.customerKey, m.customerKey)),
          );
        if (seg.pushProperties) result.propertiesUpdated += 1;
      } catch {
        result.failed += 1;
      }
      await sleep(THROTTLE_MS);
    }

    // Remove tag from contacts that left the segment. Rows whose contact id
    // LOOKUP failed keep their state row so the next push retries the removal —
    // deleting it would strand the tag on them in Omnisend forever (audit S6).
    const { ids: removeIds, unresolved } = await resolveContactIds(toRemove);
    if (removeIds.length) {
      result.tagsRemoved += await batchRemoveTag(removeIds, tag);
    }
    for (const r of toRemove) {
      if (unresolved.has(r.customerKey)) continue;
      await db
        .delete(omnisendPushState)
        .where(
          and(eq(omnisendPushState.segmentId, segmentId), eq(omnisendPushState.customerKey, r.customerKey)),
        );
    }

    await db
      .update(segments)
      .set({ lastPushedAt: new Date(), lastPushedTag: tag })
      .where(eq(segments.id, segmentId));
    await logPush(seg.id, seg.slug, result, "sync");
    return result;
    } catch (err) {
      result.error = err instanceof Error ? err.message : String(err);
      await logPush(seg.id, seg.slug, result, "sync");
      throw err;
    }
  });

  if (outcome === null) {
    // The per-segment lock was held → another push for this segment is already
    // running; skip so we don't double-fire its members' events.
    const skipped: PushResult = {
      segmentId,
      tag,
      dryRun: false,
      members: 0,
      toAdd: 0,
      toRemove: 0,
      toRefresh: 0,
      tagsAdded: 0,
      tagsRemoved: 0,
      propertiesUpdated: 0,
      eventsSent: 0,
      failed: 0,
      skipped: true,
    };
    await logPush(seg.id, seg.slug, skipped, "skipped");
    return skipped;
  }
  return outcome;
}

async function logPush(
  segmentId: number,
  slug: string,
  r: PushResult,
  action: string,
): Promise<void> {
  const db = await getDb();
  await db.insert(omnisendPushLog).values({
    segmentId,
    segmentSlug: slug,
    action,
    dryRun: r.dryRun,
    contactsMatched: r.tagsAdded + r.toRefresh,
    contactsMissing: r.failed,
    tagsAdded: r.tagsAdded,
    tagsRemoved: r.tagsRemoved,
    propertiesUpdated: r.propertiesUpdated,
    eventsSent: r.eventsSent,
    status: r.error ? "error" : "success",
    error: r.error ?? null,
    details: r as unknown as Record<string, unknown>,
  });
}

/** Push every segment that has push enabled (used by the scheduler). */
export async function pushAllEnabled(
  trigger: "manual" | "scheduled" = "manual",
): Promise<{ segments: number; results: PushResult[] }> {
  // Hard stop: never push unless write is explicitly enabled.
  if (!(await isOmnisendWriteEnabled())) return { segments: 0, results: [] };
  const db = await getDb();
  const enabled = await db.select().from(segments).where(eq(segments.pushEnabled, true));
  const results: PushResult[] = [];
  for (const s of enabled) {
    try {
      results.push(await pushSegment(s.id, { trigger }));
    } catch {
      // logged inside pushSegment
    }
  }
  return { segments: enabled.length, results };
}
