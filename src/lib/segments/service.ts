import { and, asc, desc, eq, ilike, notInArray, or, sql } from "drizzle-orm";
import { getClient, getDb } from "@/db";
import { segments, segmentMembers, customerMetrics, omnisendPushState, type Segment } from "@/db/schema";
import {
  countMatching,
  matchingKeys,
  hasAnyCondition,
  matchingSegmentIds,
  countMatchingMany,
  criteriaBaseTables,
} from "./evaluate";
import { batchRemoveTag, resolveContactIds } from "@/lib/omnisend/push";
import { escapeLike } from "@/lib/crm/contact-search";
import { isOmnisendConfigured, isOmnisendWriteEnabled } from "@/lib/settings";
import { isRecomputeRunning, MATERIALIZE_LOCK, RECOMPUTE_LOCK_TTL_S } from "@/lib/analytics/recompute";
import { withDbLock } from "@/lib/db-lock";
import { isStoreOn } from "@/lib/plugins";
import { cached } from "@/lib/cache";
import { STATIC_TEMPLATES, generateProductTemplates, slugify } from "./templates";
import type { SegmentCriteria } from "./types";

/**
 * How long the segment list may spend counting members live before it gives up
 * and shows the last known counts instead.
 *
 * listSegments() is not a page — it is a dependency of five of them (the contact
 * record, the automation and campaign builders, the product page and the export
 * page), and none of those are ABOUT segment counts; they need the names. So a
 * slow count must degrade to a slightly stale number, never hold the page.
 *
 * It held the page. One customer-written segment ("spent over £300 in the last
 * 90 days") compiled to a per-customer correlated subquery that did not finish
 * inside 30 seconds, and because the counts are computed for ALL segments at
 * once, that single segment made all five pages time out. The query is fixed —
 * but the next expensive segment someone writes should cost a stale count, not
 * an outage, and only a budget here can promise that.
 */
const LIVE_COUNT_BUDGET_MS = 4_000;

/**
 * Resolve `work` if it finishes within the budget, else `{}`.
 *
 * The work is deliberately NOT cancelled — it is a cache-filling read, so
 * letting it run to completion means the next caller gets a warm cache instead
 * of starting over. Only OUR waiting is bounded.
 */
async function withBudget(work: Promise<Record<string, number>>, ms: number): Promise<Record<string, number>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Attach the handler NOW, not inside the race. If the budget expires first the
  // race is already settled, and an unattended rejection later would crash the
  // process rather than fall back — turning the safety net into a worse outage
  // than the one it exists to prevent.
  const guarded = work.catch(() => ({}) as Record<string, number>);
  try {
    return await Promise.race([
      guarded,
      new Promise<Record<string, number>>((resolve) => {
        timer = setTimeout(() => resolve({}), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Install / refresh prebuilt template definitions (idempotent by slug). */
export async function installTemplates(productLimit = 5): Promise<{ installed: number }> {
  const db = await getDb();
  // Every prebuilt template is built on store data (RFM, lifecycle, reorder,
  // products), so with the store off there is nothing to install. Templates
  // already installed stay, and come back to life when the store is on again.
  const defs = (await isStoreOn()) ? [...STATIC_TEMPLATES, ...(await generateProductTemplates(productLimit))] : [];
  for (const d of defs) {
    await db
      .insert(segments)
      .values({
        slug: d.slug,
        name: d.name,
        description: d.description,
        kind: "template",
        category: d.category,
        criteria: d.criteria,
        isPrebuilt: true,
        omnisendTag: `seg:${d.slug}`,
        pushEvent: d.pushEvent ?? null,
      })
      .onConflictDoUpdate({
        target: [segments.projectId, segments.slug],
        set: {
          name: d.name,
          description: d.description,
          category: d.category,
          criteria: d.criteria,
          pushEvent: d.pushEvent ?? null,
          updatedAt: new Date(),
        },
      });
  }
  return { installed: defs.length };
}

/**
 * Which of the recompute-owned base tables currently hold rows.
 *
 * `runRecompute` empties and refills these in stages (customer_metrics at
 * recompute.ts:668, customer_product_stats only at :670), so "populated" is a
 * per-table fact with a window between them where one is full and the other is
 * empty. Sampled in ONE round trip because neon-http bills a request per query
 * and materializeAll asks for this once per pass.
 */
type BasePopulation = { customer_metrics: boolean; customer_product_stats: boolean };

async function readBasePopulation(): Promise<BasePopulation> {
  const { rows } = await getClient().query<{ m: boolean; p: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM customer_metrics) AS m,
            EXISTS (SELECT 1 FROM customer_product_stats) AS p`,
  );
  return { customer_metrics: Boolean(rows[0]?.m), customer_product_stats: Boolean(rows[0]?.p) };
}

/**
 * Base-table state for a caller that is NOT materializeAll.
 *
 * "Populated" only means non-empty — it cannot tell a finished rebuild from one
 * three statements in. A recompute deletes and refills customer_metrics without
 * a transaction, so a criteria edit (updateSegment) or a create landing halfway
 * through evaluates against a partial base, matches a fraction of the audience,
 * and writes that as the new membership. So these callers refuse outright while
 * a recompute is running.
 *
 * materializeAll does not come through here — it checks isRecomputeRunning()
 * once for the whole pass and then holds MATERIALIZE_LOCK, which keeps a
 * recompute from starting underneath it.
 */
async function readBaseUnlocked(): Promise<BasePopulation> {
  if (await isRecomputeRunning()) return { customer_metrics: false, customer_product_stats: false };
  return readBasePopulation();
}

/**
 * Evaluate a segment's criteria and replace its materialized member list.
 *
 * `base` lets materializeAll sample the base tables once for a whole pass, under
 * its own lock; every other caller samples for itself and additionally bails
 * while a recompute is in flight.
 */
export async function materializeSegment(id: number, base?: BasePopulation): Promise<number> {
  const db = await getDb();
  const [seg] = await db.select().from(segments).where(eq(segments.id, id));
  if (!seg) throw new Error(`Segment ${id} not found`);

  // Manual segments are hand-curated — their members live in segment_members and
  // must NEVER be evaluated away by the rule engine. Just refresh the count.
  if (seg.mode === "manual") {
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(segmentMembers)
      .where(eq(segmentMembers.segmentId, id));
    await db.update(segments).set({ memberCount: n, lastEvaluatedAt: new Date() }).where(eq(segments.id, id));
    return n;
  }

  // Refuse to act on a result computed against a base table that is currently
  // EMPTY — every write below is destructive in one direction or the other.
  //
  // recompute TRUNCATEs customer_product_stats (recompute.ts:666), refills
  // customer_metrics (:668), and only then refills customer_product_stats
  // (:670). For the whole span between :668 and :670 a product segment's
  // `EXISTS (SELECT 1 FROM customer_product_stats …)` matches nobody — so
  // `keys` is empty, the else-branch below DELETEs the entire audience, and
  // memberCount is written 0. The loss is durable. The negated forms
  // (notBoughtProduct / notBoughtCategory) fail the opposite way: NOT EXISTS
  // against an empty table is TRUE for everyone, so the segment swallows the
  // whole customer base — and a push then tags all of them in Omnisend.
  //
  // The previous guard sampled `customer_metrics` once in materializeAll. Both
  // halves of that were wrong: customer_metrics is the table recompute refills
  // FIRST (so it reads populated exactly when the product tables are not), and
  // one sample before a minute-long loop says nothing about the segments
  // reached later. Checked per segment, against the tables that segment's own
  // SQL reads.
  const need = criteriaBaseTables(seg.criteria);
  const pop = base ?? (await readBaseUnlocked());
  const empty = need.filter((t) => !pop[t as keyof BasePopulation]);
  if (empty.length) {
    console.warn(
      `[segments] segment ${id} can't be evaluated right now (${empty.join(", ")} mid-rebuild) — ` +
        `leaving its membership alone rather than wiping it`,
    );
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(segmentMembers)
      .where(eq(segmentMembers.segmentId, id));
    return n; // unchanged; lastEvaluatedAt deliberately NOT stamped — nothing was evaluated
  }

  const keys = await matchingKeys(seg.criteria);
  const now = new Date();
  // Diff, don't rebuild. The old DELETE-all-then-INSERT left a window (no
  // transactions on neon-http) where the segment had ZERO members: an Omnisend
  // push reading it then saw everyone as a leaver, mass-untagged the audience,
  // and the next push re-added them all — re-firing the segment's push event
  // for every member (duplicate automation emails). Removing only leavers and
  // adding only joiners never passes through empty, and stops `addedAt` being
  // reset for members who never left.
  if (keys.length) {
    await db
      .delete(segmentMembers)
      .where(and(eq(segmentMembers.segmentId, id), notInArray(segmentMembers.customerKey, keys)));
    const CHUNK = 1000;
    for (let i = 0; i < keys.length; i += CHUNK) {
      await db
        .insert(segmentMembers)
        .values(keys.slice(i, i + CHUNK).map((k) => ({ segmentId: id, customerKey: k, addedAt: now })))
        .onConflictDoNothing();
    }
  } else {
    await db.delete(segmentMembers).where(eq(segmentMembers.segmentId, id));
  }
  await db
    .update(segments)
    .set({ memberCount: keys.length, lastEvaluatedAt: now })
    .where(eq(segments.id, id));
  return keys.length;
}

export async function materializeAll(): Promise<{ segments: number; members: number }> {
  // Hold the MATERIALIZE lock for the whole pass, and refuse to start under a
  // recompute.
  //
  // Deliberately not RECOMPUTE_LOCK, which is what v0.5.227 used. Taking that
  // one did give mutual exclusion, but it also made isRecomputeRunning() true
  // for the whole pass — and that predicate is a GATE, not just a cache hint:
  // campaigns/store.ts refuses to freeze a campaign audience while it holds. So
  // launching a campaign during a routine segment pass began failing with
  // "Customer data is being refreshed", precisely when the data was complete.
  // Two keys, each side checking the other (see MATERIALIZE_LOCK).
  //
  // The caller only reaches here after ITS recompute succeeded — but runRecompute
  // releases the lock in its `finally`, before pipeline.ts calls us, and
  // claimRecomputeIfDue only re-arms its debounce once the whole
  // recompute+materialize has resolved. So a second instance was free to start a
  // fresh DELETE/TRUNCATE-then-rebuild while we were still looping over ~60
  // segments at CONCURRENCY 4 — reading half-built tables the entire time.
  //
  // The mutex is what actually closes that window; the per-segment base checks
  // inside materializeSegment then cover the cases a lock can't (a recompute
  // that errored half-way, or a store with no data yet). Skipping is always
  // safe — stale membership beats wiped membership.
  if (await isRecomputeRunning()) {
    console.warn("[segments] a recompute is in progress — skipping materialize (its own pass will re-materialize)");
    return { segments: 0, members: 0 };
  }
  const done = await withDbLock(MATERIALIZE_LOCK, RECOMPUTE_LOCK_TTL_S, async () => {
    const db = await getDb();
    const base = await readBasePopulation();
    const all = await db.select({ id: segments.id }).from(segments);
    // Materialize in bounded-concurrency batches — each segment writes a disjoint
    // segmentId so they parallelize safely; the cap protects Neon's connection pool.
    const CONCURRENCY = 4;
    let members = 0;
    for (let i = 0; i < all.length; i += CONCURRENCY) {
      const counts = await Promise.all(all.slice(i, i + CONCURRENCY).map((s) => materializeSegment(s.id, base)));
      members += counts.reduce((a, b) => a + b, 0);
    }
    return { segments: all.length, members };
  });
  if (!done) {
    console.warn("[segments] another materialize is already running — skipping this pass");
    return { segments: 0, members: 0 };
  }
  return done;
}

/**
 * Segments with a LIVE member count.
 *
 * `segments.memberCount` is only written by materializeSegment (nightly, or on a
 * criteria edit), so the stored number drifts all day — a segment reads "412
 * members" while the criteria actually match 380 right now. The count is derived
 * here instead, in one combined query for all segments; the row's stored
 * memberCount stays as the snapshot the Omnisend push audience was built from.
 *
 * Cached briefly: this is one statement but N table scans server-side, and the
 * list page is a frequent render. 60s is short enough that a status change shows
 * up while you're still looking at the screen. (cache.ts is a passthrough under
 * test, so this stays deterministic for tests.)
 */
export async function listSegments(): Promise<Segment[]> {
  const db = await getDb();
  const rows = await db.select().from(segments).orderBy(asc(segments.category), asc(segments.name));
  if (!rows.length) return rows;
  // While recompute is rebuilding customer_metrics (DELETE + INSERT, no
  // transaction), a live scan would count against a near-empty base — and then
  // CACHE those zeros for 60s. Serve the stored snapshot counts until it's done.
  if (await isRecomputeRunning()) {
    return [...rows].sort(
      (a, b) => (a.category ?? "").localeCompare(b.category ?? "") || b.memberCount - a.memberCount,
    );
  }
  // Manual segments aren't rule-evaluated — their stored memberCount is the truth
  // (kept fresh by add/remove). Only dynamic segments get the live-criteria count.
  const dynamicRows = rows.filter((r) => r.mode !== "manual");
  const live = await withBudget(
    cached(
      `segments:counts:${dynamicRows.map((r) => `${r.id}:${r.updatedAt?.getTime() ?? 0}`).join(",")}`,
      60,
      async () => Object.fromEntries(await countMatchingMany(dynamicRows)),
    ),
    LIVE_COUNT_BUDGET_MS,
  );
  return rows
    .map((r) => ({ ...r, memberCount: r.mode === "manual" ? r.memberCount : (live[r.id] ?? r.memberCount) }))
    .sort((a, b) => (a.category ?? "").localeCompare(b.category ?? "") || b.memberCount - a.memberCount);
}

export async function getSegment(id: number): Promise<Segment | null> {
  const db = await getDb();
  const [s] = await db.select().from(segments).where(eq(segments.id, id));
  return s ?? null;
}

async function uniqueSlug(base: string): Promise<string> {
  const db = await getDb();
  const root = base || "segment";
  const existing = await db
    .select({ slug: segments.slug })
    .from(segments)
    .where(ilike(segments.slug, `${root}%`));
  const taken = new Set(existing.map((e) => e.slug));
  if (!taken.has(root)) return root;
  let i = 2;
  while (taken.has(`${root}-${i}`)) i += 1;
  return `${root}-${i}`;
}

export async function createSegment(input: {
  name: string;
  description?: string;
  criteria: SegmentCriteria;
  category?: string;
  omnisendTag?: string;
  color?: string;
  mode?: "dynamic" | "manual";
}): Promise<Segment> {
  const mode = input.mode === "manual" ? "manual" : "dynamic";
  // A dynamic segment needs rules (an empty rule would match everyone); a manual
  // segment has no rules by design — its members are added by hand.
  if (mode === "dynamic" && !hasAnyCondition(input.criteria)) {
    throw new Error("A segment needs at least one condition — an empty rule would match every customer.");
  }
  const db = await getDb();
  const slug = await uniqueSlug(slugify(input.name));
  const [s] = await db
    .insert(segments)
    .values({
      slug,
      name: input.name,
      description: input.description ?? null,
      // Manual segments store an empty rule; membership comes from segment_members.
      criteria: mode === "manual" ? { match: "all", conditions: [] } : input.criteria,
      kind: "custom",
      mode,
      category: input.category ?? "custom",
      color: input.color ?? null,
      isPrebuilt: false,
      omnisendTag: input.omnisendTag ?? `seg:${slug}`,
    })
    .returning();
  await materializeSegment(s.id);
  return (await getSegment(s.id)) ?? s;
}

/** Member keys of a MANUAL segment — the audience source in place of criteria. */
export async function manualMemberKeys(segmentId: number): Promise<string[]> {
  const db = await getDb();
  const rows = await db
    .select({ k: segmentMembers.customerKey })
    .from(segmentMembers)
    .where(eq(segmentMembers.segmentId, segmentId));
  return rows.map((r) => r.k);
}

/** Add contacts to a MANUAL segment (no-op set semantics — re-adding is fine). */
export async function addManualMembers(segmentId: number, customerKeys: string[]): Promise<number> {
  const keys = [...new Set(customerKeys.map((k) => k.trim()).filter(Boolean))];
  if (!keys.length) return 0;
  const db = await getDb();
  const now = new Date();
  const CHUNK = 1000;
  for (let i = 0; i < keys.length; i += CHUNK) {
    await db
      .insert(segmentMembers)
      .values(keys.slice(i, i + CHUNK).map((k) => ({ segmentId, customerKey: k, addedAt: now })))
      .onConflictDoNothing();
  }
  await refreshManualCount(segmentId);
  return keys.length;
}

/** Remove one hand-added contact from a manual segment. */
export async function removeManualMember(segmentId: number, customerKey: string): Promise<void> {
  const db = await getDb();
  await db
    .delete(segmentMembers)
    .where(and(eq(segmentMembers.segmentId, segmentId), eq(segmentMembers.customerKey, customerKey)));
  await refreshManualCount(segmentId);
}

async function refreshManualCount(segmentId: number): Promise<void> {
  const db = await getDb();
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(segmentMembers)
    .where(eq(segmentMembers.segmentId, segmentId));
  await db.update(segments).set({ memberCount: n, lastEvaluatedAt: new Date() }).where(eq(segments.id, segmentId));
}

export async function updateSegment(
  id: number,
  input: Partial<{
    name: string;
    description: string;
    criteria: SegmentCriteria;
    omnisendTag: string;
    color: string | null;
    pushEnabled: boolean;
    pushProperties: boolean;
    pushEvent: string | null;
  }>,
): Promise<Segment | null> {
  if (input.criteria !== undefined && !hasAnyCondition(input.criteria)) {
    throw new Error("A segment needs at least one condition — an empty rule would match every customer.");
  }
  const db = await getDb();
  // Build the SET clause from an explicit allow-list of editable columns rather
  // than spreading `input`. Callers pass request JSON straight through, so a bare
  // spread would make tenant scope (orgId/projectId), slug, kind, isPrebuilt and
  // memberCount mass-assignable — never allow that.
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (input.name !== undefined) set.name = input.name;
  if (input.description !== undefined) set.description = input.description;
  if (input.criteria !== undefined) set.criteria = input.criteria;
  if (input.omnisendTag !== undefined) set.omnisendTag = input.omnisendTag;
  if (input.color !== undefined) set.color = input.color;
  if (input.pushEnabled !== undefined) set.pushEnabled = input.pushEnabled;
  if (input.pushProperties !== undefined) set.pushProperties = input.pushProperties;
  if (input.pushEvent !== undefined) set.pushEvent = input.pushEvent;
  const [s] = await db
    .update(segments)
    .set(set)
    .where(eq(segments.id, id))
    .returning();
  if (s && input.criteria) await materializeSegment(id);
  return s ?? null;
}

export interface CustomerSegment {
  id: number;
  name: string;
  color: string | null;
  category: string | null;
}

/** The segments (from the segments table) a customer is currently a member of. */
/**
 * The segments this contact is in RIGHT NOW.
 *
 * Evaluates the criteria live rather than reading `segment_members`, which is a
 * snapshot rebuilt nightly — so changing a contact's status or tags used to leave
 * these badges showing yesterday's answer until the pipeline ran. Two queries
 * total (segments, then one combined evaluation), regardless of how many segments
 * exist. `segment_members` remains the bulk audience for the Omnisend push.
 */
export async function listCustomerSegments(customerKey: string): Promise<CustomerSegment[]> {
  const db = await getDb();
  // Same shield as listSegments: mid-recompute the live evaluation would say
  // "no segments" for everyone. The snapshot is at worst a day old — far better
  // than badges blinking out whenever the pipeline runs.
  if (await isRecomputeRunning()) {
    return db
      .select({ id: segments.id, name: segments.name, color: segments.color, category: segments.category })
      .from(segmentMembers)
      .innerJoin(segments, eq(segments.id, segmentMembers.segmentId))
      .where(eq(segmentMembers.customerKey, customerKey))
      .orderBy(asc(segments.category), asc(segments.name));
  }
  const all = await db
    .select({
      id: segments.id,
      name: segments.name,
      color: segments.color,
      category: segments.category,
      criteria: segments.criteria,
      mode: segments.mode,
    })
    .from(segments)
    .orderBy(asc(segments.category), asc(segments.name));
  if (!all.length) return [];
  // Dynamic segments match by live criteria; manual segments match by explicit
  // membership (they have no rules to evaluate).
  const ids = await matchingSegmentIds(
    all.filter((s) => s.mode !== "manual"),
    customerKey,
  );
  const manualRows = await db
    .select({ segmentId: segmentMembers.segmentId })
    .from(segmentMembers)
    .where(eq(segmentMembers.customerKey, customerKey));
  const manualIds = new Set(manualRows.map((r) => r.segmentId));
  return all
    .filter((s) => ids.has(s.id) || (s.mode === "manual" && manualIds.has(s.id)))
    .map(({ id, name, color, category }) => ({ id, name, color, category }));
}

export async function deleteSegment(id: number): Promise<void> {
  const db = await getDb();
  // Omnisend hygiene (audit S6): deleting the segment locally would strand its
  // tag on every contact it was ever pushed to. Best-effort — an Omnisend outage
  // must not block the delete, but the attempt and its failure are logged.
  const [seg] = await db.select().from(segments).where(eq(segments.id, id));
  if (seg) {
    const pushed = await db.select().from(omnisendPushState).where(eq(omnisendPushState.segmentId, id));
    if (pushed.length && (await isOmnisendConfigured()) && (await isOmnisendWriteEnabled())) {
      try {
        const tag = seg.lastPushedTag ?? seg.omnisendTag ?? `seg:${seg.slug}`;
        const { ids } = await resolveContactIds(pushed);
        if (ids.length) await batchRemoveTag(ids, tag);
      } catch (e) {
        console.error(`[segments] delete ${id}: omnisend un-tag failed — tag left on pushed contacts:`, e);
      }
    }
    await db.delete(omnisendPushState).where(eq(omnisendPushState.segmentId, id));
  }
  await db.delete(segmentMembers).where(eq(segmentMembers.segmentId, id));
  await db.delete(segments).where(eq(segments.id, id));
}

export async function previewCount(criteria: SegmentCriteria): Promise<number> {
  return countMatching(criteria);
}

export interface MemberRow {
  customerKey: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  ordersCount: number;
  totalSpent: string | null;
  rfmSegment: string | null;
  lifecycleStage: string | null;
  recencyDays: number | null;
  predictedNextOrderAt: Date | null;
}

export async function getMembers(
  id: number,
  opts: { limit?: number; offset?: number; search?: string } = {},
): Promise<{ rows: MemberRow[]; total: number }> {
  const db = await getDb();
  const limit = Math.min(500, Math.max(1, opts.limit ?? 50));
  const offset = Math.max(0, opts.offset ?? 0);
  const search = opts.search?.trim();

  const filters = [eq(segmentMembers.segmentId, id)];
  if (search) {
    const like = `%${escapeLike(search)}%`;
    filters.push(
      or(
        ilike(customerMetrics.email, like),
        ilike(customerMetrics.firstName, like),
        ilike(customerMetrics.lastName, like),
      )!,
    );
  }
  const where = and(...filters);

  const rows = await db
    .select({
      customerKey: customerMetrics.customerKey,
      email: customerMetrics.email,
      firstName: customerMetrics.firstName,
      lastName: customerMetrics.lastName,
      ordersCount: customerMetrics.ordersCount,
      totalSpent: customerMetrics.totalSpent,
      rfmSegment: customerMetrics.rfmSegment,
      lifecycleStage: customerMetrics.lifecycleStage,
      recencyDays: customerMetrics.recencyDays,
      predictedNextOrderAt: customerMetrics.predictedNextOrderAt,
    })
    .from(segmentMembers)
    .innerJoin(customerMetrics, eq(customerMetrics.customerKey, segmentMembers.customerKey))
    .where(where)
    .orderBy(desc(customerMetrics.totalSpent))
    .limit(limit)
    .offset(offset);

  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(segmentMembers)
    .innerJoin(customerMetrics, eq(customerMetrics.customerKey, segmentMembers.customerKey))
    .where(where);

  return { rows, total: n };
}
