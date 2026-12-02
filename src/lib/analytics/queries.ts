import { and, asc, desc, eq, gte, ilike, lt, lte, or, sql, type SQL, type AnyColumn } from "drizzle-orm";
import { londonDayStart, londonDayAfter } from "@/lib/crm/time-sql";
import { getDb, getClient } from "@/db";
import { escapeLike } from "@/lib/crm/contact-search";
import {
  customerMetrics,
  segmentMembers,
  productReplenishment,
  categoryReplenishment,
  wooProductCategories,
  cohortRetention,
  wooOrders,
  syncRuns,
  omnisendPushLog,
  type CustomerMetric,
  type ProductReplenishment,
  type CategoryReplenishment,
  type SyncRun,
  type OmnisendPushLog,
} from "@/db/schema";
import { cached } from "@/lib/cache";
import { isRecomputeRunning } from "@/lib/analytics/recompute";
import { isStoreOn } from "@/lib/plugins";
import { getProjectPreferences } from "@/lib/crm/project-preferences";

/**
 * Most common order currency, used for display formatting. With the store off,
 * or no orders yet, it is the Display currency from Project preferences.
 */
export async function storeCurrency(): Promise<string> {
  // Only the orders query is cached (it shifts on a store re-sync, which busts
  // "analytics"). The store switch and the preference are read live, so a
  // change takes effect without waiting out the cache.
  if (await isStoreOn()) {
    const fromOrders = await ordersCurrency();
    if (fromOrders) return fromOrders;
  }
  return (await getProjectPreferences()).currency;
}

/**
 * The orders' own currency (the most common one), or null when there are no
 * orders. It does not look at the store switch or the Display currency, so the
 * sync can use it and behave the same whatever the switch says.
 */
export async function ordersCurrency(): Promise<string | null> {
  const c = await cached("analytics:currency", 600, () => storeCurrencyUncached());
  return c || null;
}

async function storeCurrencyUncached(): Promise<string> {
  const db = await getDb();
  const [row] = await db
    .select({ c: wooOrders.currency, n: sql<number>`count(*)::int` })
    .from(wooOrders)
    .groupBy(wooOrders.currency)
    .orderBy(desc(sql`count(*)`))
    .limit(1);
  return row?.c ?? "";
}

// Re-exported for server callers that already import them from here. Client
// components must import from @/lib/analytics/constants directly — importing
// them via this module pulls the analytics engine into the browser bundle.
export { LIFECYCLE_STAGES, FREQUENCY_BANDS, RFM_SEGMENTS, REORDER_STATUSES } from "./constants";

/**
 * The instant the current month starts in Europe/London, as a SQL fragment.
 *
 * The store's calendar is the UK business calendar, so "new this month" is the
 * London month — a bare `date_trunc('month', now())` would open the month at UTC
 * midnight, which during BST is 01:00 London and silently drops the first hour
 * of the 1st. Same shape as LOCAL_TODAY_START in `@/lib/crm/time-sql`, one
 * granularity up; it lives here because both the list filter below and the chip
 * counts in `contacts-views.ts` must cut the month at exactly the same instant.
 */
export const LONDON_MONTH_START = `(date_trunc('month', now() AT TIME ZONE 'Europe/London') AT TIME ZONE 'Europe/London')`;

export interface CustomerFilter {
  search?: string;
  lifecycle?: string;
  band?: string;
  rfm?: string;
  /** A stored reorder_status, or the pseudo-value "due" = overdue + due soon. */
  reorder?: string;
  /** "month" = first paid order falls in the current London calendar month. */
  joined?: string;
  /** "none" = no account owner assigned; otherwise a user id. */
  owner?: string;
  segmentId?: number;
  /** Manual tag (§13). */
  tag?: string;
  /** Last-order date range (YYYY-MM-DD). */
  from?: string;
  to?: string;
  /** "Last contacted" filter: "" (any), "never", or "7"/"14"/"30"/"90" = not contacted in > N days. */
  contacted?: string;
  sort?: string;
  dir?: "asc" | "desc";
}

/** Latest OUTBOUND touch of any channel (call, email, SMS, …) — powers the
 * "Last contacted" column, sort and filter. Correlated subquery: only evaluated
 * when the user actually sorts or filters by it, so default loads are unaffected. */
const lastContactedSql = sql`(select max(m.created_at) from messages m where m.customer_key = ${customerMetrics.customerKey} and m.direction = 'out')`;

/** The contact's primary open (non-terminal) deal, when the Deals plugin is on —
 * the source of truth for the pipeline column, so a live deal always wins over the
 * standalone contact stage. */
export interface OpenDeal {
  id: number;
  stage: string;
  title: string;
}

/** The disposition of the most recent call someone logged against a contact. */
export interface LastCall {
  /** A CALL_OUTCOMES value — reached, voicemail, no_answer, … */
  outcome: string;
  /** When THAT CALL happened, which is not necessarily `lastContactedAt`: a
   * campaign email sent yesterday is a later "contact" than last week's call.
   * Carried so the column can say which, instead of implying the two are one. */
  at: string;
}

export interface CustomerListRow extends CustomerMetric {
  lastContactedAt: string | null;
  /** Most recent logged call + its outcome, or null if nobody has called. */
  lastCall: LastCall | null;
  /** §14 pipeline stage set on the contact (DEAL_STAGES value), or null if unset.
   * Only shown when the contact has no open deal (openDeal wins). */
  pipelineStage: string | null;
  /** The contact's most-recent open deal (Deals plugin on), else null. */
  openDeal: OpenDeal | null;
  /** Contact phone (from customer_contact billing), for click-to-call / log-call
   * straight from the list. Null when we have no number on file. */
  phone: string | null;
  /** Clinic / business name (customer_contact.company). On a B2B store this is
   * the account's real handle, so the list renders it as the row title with the
   * person beneath — null falls back to the person, then the email. */
  company: string | null;
  /** Billing name from customer_contact — the fallback when customer_metrics has
   * no first/last name (guest orders often carry one but not the other). */
  contactName: string | null;
}

const SORT_COLUMNS: Record<string, AnyColumn> = {
  totalSpent: customerMetrics.totalSpent,
  ordersCount: customerMetrics.ordersCount,
  recencyDays: customerMetrics.recencyDays,
  lastOrderAt: customerMetrics.lastOrderAt,
  clv: customerMetrics.clv,
  predictedClv: customerMetrics.predictedClv,
  churnRisk: customerMetrics.churnRisk,
  avgInterpurchaseDays: customerMetrics.avgInterpurchaseDays,
  daysUntilDue: customerMetrics.daysUntilDue,
};

function buildFilters(f: CustomerFilter): SQL | undefined {
  const conds: (SQL | undefined)[] = [];
  if (f.search) {
    const like = `%${escapeLike(f.search.trim())}%`;
    conds.push(
      or(
        ilike(customerMetrics.email, like),
        ilike(customerMetrics.firstName, like),
        ilike(customerMetrics.lastName, like),
        // The clinic IS the account on this store, and the row title the list
        // renders is `customer_contact.company` — searching only the metrics
        // table meant typing the name you can see on screen returned nothing.
        // customer_contact is primary-keyed on customer_key, so the EXISTS is an
        // index probe per candidate row, not a second scan.
        sql`exists (select 1 from customer_contact cc
                     where cc.customer_key = ${customerMetrics.customerKey}
                       and (cc.company ilike ${like} or cc.name ilike ${like}))`,
      ),
    );
  }
  if (f.lifecycle) conds.push(eq(customerMetrics.lifecycleStage, f.lifecycle));
  if (f.band) conds.push(eq(customerMetrics.frequencyBand, f.band));
  if (f.rfm) conds.push(eq(customerMetrics.rfmSegment, f.rfm));
  if (f.reorder) {
    // "due" is a VIEW, not a stored status: the reorder queue everything else in
    // the app counts (briefingQueues, riskHealth) is overdue + due_soon together.
    // The individual statuses stay addressable — ?reorder=overdue is what the
    // home page's queue card links to.
    conds.push(
      f.reorder === "due"
        ? sql`${customerMetrics.reorderStatus} in ('overdue', 'due_soon')`
        : eq(customerMetrics.reorderStatus, f.reorder),
    );
  }
  // Deliberately NOT ?lifecycle=New: that is a tenure band (new for N days AND
  // at most 2 orders), which is a different question from "arrived this month".
  if (f.joined === "month") conds.push(sql`${customerMetrics.firstOrderAt} >= ${sql.raw(LONDON_MONTH_START)}`);
  if (f.owner === "none") {
    // A missing ownership row counts as unassigned, which is why this is NOT
    // EXISTS rather than a join on a null assignee.
    conds.push(
      sql`not exists (select 1 from customer_ownership o
                       where o.customer_key = ${customerMetrics.customerKey}
                         and o.assigned_user_id is not null)`,
    );
  } else if (f.owner) {
    const ownerId = Number(f.owner);
    if (Number.isInteger(ownerId) && ownerId > 0)
      conds.push(
        sql`exists (select 1 from customer_ownership o
                     where o.customer_key = ${customerMetrics.customerKey}
                       and o.assigned_user_id = ${ownerId})`,
      );
  }
  if (f.tag)
    conds.push(
      sql`exists (select 1 from customer_tags ct where ct.customer_key = ${customerMetrics.customerKey} and ct.tag = ${f.tag})`,
    );
  // London-midnight window (audit A7): the old server-local `T00:00:00` parse was
  // an hour off during BST, and the `lte(T23:59:59)` end left a 1-second hole —
  // exclusive next-midnight (londonDayAfter) covers the whole final day.
  const fromInstant = londonDayStart(f.from);
  const toInstant = londonDayAfter(f.to);
  if (fromInstant) conds.push(gte(customerMetrics.lastOrderAt, fromInstant));
  if (toInstant) conds.push(lt(customerMetrics.lastOrderAt, toInstant));
  if (f.contacted === "never") {
    conds.push(sql`${lastContactedSql} is null`);
  } else if (f.contacted) {
    // make_interval(days => …) takes an int4 — a fractional URL value like
    // ?contacted=7.5 would make Postgres reject the parameter and 500 the list.
    const days = Number(f.contacted);
    if (Number.isInteger(days) && days > 0)
      conds.push(sql`(${lastContactedSql} is null or ${lastContactedSql} < now() - make_interval(days => ${days}))`);
  }
  return conds.length ? and(...conds) : undefined;
}

export async function listCustomers(
  f: CustomerFilter,
  page: { limit: number; offset: number },
  opts: { withDeals?: boolean } = {},
): Promise<{ rows: CustomerListRow[]; total: number }> {
  const db = await getDb();
  const where = buildFilters(f);
  const sortCol = SORT_COLUMNS[f.sort ?? "totalSpent"] ?? customerMetrics.totalSpent;
  const order =
    f.sort === "last_contacted"
      ? f.dir === "asc"
        ? sql`${lastContactedSql} asc nulls last`
        : sql`${lastContactedSql} desc nulls last`
      : f.dir === "asc"
        ? asc(sortCol)
        : desc(sortCol);

  const base = db.select().from(customerMetrics);
  const countBase = db.select({ n: sql<number>`count(*)::int` }).from(customerMetrics);

  // Segment membership filter requires a join.
  if (f.segmentId) {
    const join = eq(segmentMembers.customerKey, customerMetrics.customerKey);
    const segWhere = and(eq(segmentMembers.segmentId, f.segmentId), where);
    const rows = await db
      .select()
      .from(customerMetrics)
      .innerJoin(segmentMembers, join)
      .where(segWhere)
      .orderBy(order)
      .limit(page.limit)
      .offset(page.offset);
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(customerMetrics)
      .innerJoin(segmentMembers, join)
      .where(segWhere);
    return { rows: await attachRowExtras(rows.map((r) => r.customer_metrics), opts.withDeals), total: n };
  }

  const rows = await base.where(where).orderBy(order).limit(page.limit).offset(page.offset);
  const [{ n }] = await countBase.where(where);
  return { rows: await attachRowExtras(rows, opts.withDeals), total: n };
}

/** Attach per-row extras to a page of customers — the latest outbound-touch
 * timestamp, the contact's standalone pipeline stage, and (Deals plugin on) the
 * contact's primary open deal — via batched queries bounded by the page size
 * (keeps the row shape simple, no per-row round-trips). `withDeals` is gated on
 * the plugin so a plugin-off store never surfaces deal stages. */
async function attachRowExtras(rows: CustomerMetric[], withDeals = false): Promise<CustomerListRow[]> {
  if (!rows.length) return [];
  const keys = rows.map((r) => r.customerKey);
  const client = getClient();
  const noDeals = { rows: [] as { customer_key: string; id: number; stage: string; title: string }[] };
  const [{ rows: lc }, { rows: ps }, { rows: dl }, { rows: ph }, { rows: cl }] = await Promise.all([
    client.query<{ customer_key: string; last: string | null }>(
      `select customer_key, max(created_at)::text as last from messages where customer_key = any($1::text[]) and direction = 'out' group by customer_key`,
      [keys],
    ),
    client.query<{ customer_key: string; pipeline_stage: string | null }>(
      `select customer_key, pipeline_stage from customer_profile where customer_key = any($1::text[])`,
      [keys],
    ),
    // Primary open deal per contact = most-recently-updated non-terminal deal.
    // (terminal stages are 'converted' / 'lost' — see DEAL_TERMINAL.)
    withDeals
      ? client.query<{ customer_key: string; id: number; stage: string; title: string }>(
          `select distinct on (customer_key) customer_key, id, stage, title
             from deals
            where customer_key = any($1::text[]) and stage not in ('converted', 'lost')
            order by customer_key, updated_at desc`,
          [keys],
        )
      : Promise.resolve(noDeals),
    // No `and phone is not null` predicate: this row also carries the clinic
    // name the list renders as its TITLE, so filtering on the phone would have
    // left every contact with a company but no number showing an email where
    // their clinic name should be.
    client.query<{ customer_key: string; phone: string | null; company: string | null; name: string | null }>(
      `select customer_key, phone, company, name from customer_contact where customer_key = any($1::text[])`,
      [keys],
    ),
    // Most recent LOGGED call per contact. `outcome is not null` is what
    // separates a call someone dispositioned from a raw Twilio leg, which lands
    // in the same table with the same channel and nothing to report.
    // DISTINCT ON reads straight down messages_customer_created_idx
    // (customer_key, created_at DESC) — first row per key, no sort.
    client.query<{ customer_key: string; outcome: string; at: string }>(
      `select distinct on (customer_key) customer_key, outcome, created_at::text as at
         from messages
        where customer_key = any($1::text[]) and channel = 'call' and outcome is not null
        order by customer_key, created_at desc`,
      [keys],
    ),
  ]);
  const lastMap = new Map(lc.map((r) => [r.customer_key, r.last]));
  const stageMap = new Map(ps.map((r) => [r.customer_key, r.pipeline_stage]));
  const dealMap = new Map(dl.map((r) => [r.customer_key, { id: r.id, stage: r.stage, title: r.title }]));
  const contactMap = new Map(ph.map((r) => [r.customer_key, r]));
  const callMap = new Map(cl.map((r) => [r.customer_key, { outcome: r.outcome, at: r.at }]));
  return rows.map((r) => ({
    ...r,
    lastContactedAt: lastMap.get(r.customerKey) ?? null,
    pipelineStage: stageMap.get(r.customerKey) ?? null,
    openDeal: dealMap.get(r.customerKey) ?? null,
    phone: contactMap.get(r.customerKey)?.phone ?? null,
    company: contactMap.get(r.customerKey)?.company ?? null,
    contactName: contactMap.get(r.customerKey)?.name ?? null,
    lastCall: callMap.get(r.customerKey) ?? null,
  }));
}

/**
 * Every filtered contact, projected to exactly the columns the CSV writes.
 *
 * Deliberately NOT listCustomers with a huge limit, which is what it used to be.
 * That reused the PAGE loader on ~33k rows, so one export issued six queries:
 * the base select, a count(*) whose total the export never reads, and then
 * attachRowExtras firing four more — a GROUP BY over the whole messages table,
 * a customer_profile scan, a customer_contact scan and a DISTINCT ON over calls
 * — each binding the entire 33k key list as a single `= any($1::text[])`
 * parameter, roughly a megabyte per request on the neon-http driver. Every one
 * of those four results was then discarded: CUSTOMER_CSV_COLUMNS reads none of
 * lastContactedAt, pipelineStage, openDeal, phone or lastCall.
 *
 * attachRowExtras documents itself as "batched queries bounded by the page
 * size". On this path there was no page.
 *
 * Selecting only the nine exported columns also keeps the row payload small —
 * customer_metrics has ~38 columns and the CSV wants nine of them.
 */
export async function allCustomersForExport(f: CustomerFilter): Promise<CustomerMetric[]> {
  const db = await getDb();
  const where = buildFilters(f);
  const cols = {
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
  };
  // Honour the sort the operator had applied, like the list they exported from.
  // Hard-coding "biggest spender first" silently reordered their file — someone
  // who sorted by "least recently contacted" to work a win-back list got a
  // spend-ranked CSV instead, with no indication the order had changed.
  // `last_contacted` is deliberately not offered here: it sorts by a correlated
  // subquery over the whole messages table, which is exactly the per-row cost
  // this rewrite removed, so it falls back to the default.
  const sortCol = SORT_COLUMNS[f.sort ?? "totalSpent"] ?? customerMetrics.totalSpent;
  const order = f.dir === "asc" ? asc(sortCol) : desc(sortCol);

  // Same segment-join shape as listCustomers — an export honours the segment
  // filter the operator had applied, or it silently exports the wrong people.
  if (f.segmentId) {
    return (await db
      .select(cols)
      .from(customerMetrics)
      .innerJoin(segmentMembers, eq(segmentMembers.customerKey, customerMetrics.customerKey))
      .where(and(eq(segmentMembers.segmentId, f.segmentId), where))
      .orderBy(order)) as unknown as CustomerMetric[];
  }
  return (await db.select(cols).from(customerMetrics).where(where).orderBy(order)) as unknown as CustomerMetric[];
}

export async function listProducts(
  opts: { categoryId?: number; brand?: string } = {},
): Promise<ProductReplenishment[]> {
  const db = await getDb();
  if (opts.categoryId) {
    const rows = await db
      .select()
      .from(productReplenishment)
      .innerJoin(
        wooProductCategories,
        eq(wooProductCategories.productId, productReplenishment.productId),
      )
      .where(
        and(
          eq(wooProductCategories.categoryId, opts.categoryId),
          opts.brand ? eq(productReplenishment.brand, opts.brand) : undefined,
        ),
      )
      .orderBy(desc(productReplenishment.buyersCount));
    return rows.map((r) => r.product_replenishment);
  }
  return db
    .select()
    .from(productReplenishment)
    .where(opts.brand ? eq(productReplenishment.brand, opts.brand) : undefined)
    .orderBy(desc(productReplenishment.buyersCount));
}

export async function listCategoryReplenishment(): Promise<CategoryReplenishment[]> {
  const db = await getDb();
  return db.select().from(categoryReplenishment).orderBy(desc(categoryReplenishment.revenue));
}

export interface CadenceRow {
  customerKey: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  paidOrdersCount: number;
  medianInterpurchaseDays: string | null;
  recencyDays: number | null;
  predictedNextOrderAt: Date | null;
  reorderStatus: string | null;
  totalSpent: string | null;
}

export async function spendPercentiles(): Promise<{ p50: number; p80: number; p90: number }> {
  // Derived from customer_metrics, which only changes on recompute (busts "analytics").
  // During a recompute the base is transiently near-empty; compute fresh but don't
  // cache the zeros for the 300s TTL (audit 2026-07-25, completing audit #27).
  if (await isRecomputeRunning()) return spendPercentilesUncached();
  return cached("analytics:spendPercentiles", 300, () => spendPercentilesUncached());
}

async function spendPercentilesUncached(): Promise<{ p50: number; p80: number; p90: number }> {
  const db = await getDb();
  const [r] = await db
    .select({
      p50: sql<string>`coalesce(percentile_cont(0.5) within group (order by ${customerMetrics.totalSpent}),0)`,
      p80: sql<string>`coalesce(percentile_cont(0.8) within group (order by ${customerMetrics.totalSpent}),0)`,
      p90: sql<string>`coalesce(percentile_cont(0.9) within group (order by ${customerMetrics.totalSpent}),0)`,
    })
    .from(customerMetrics);
  return { p50: Number(r.p50), p80: Number(r.p80), p90: Number(r.p90) };
}

export async function recentSyncRuns(limit = 8): Promise<SyncRun[]> {
  const db = await getDb();
  return db.select().from(syncRuns).orderBy(desc(syncRuns.startedAt)).limit(limit);
}

export async function recentPushLog(limit = 8): Promise<OmnisendPushLog[]> {
  const db = await getDb();
  return db.select().from(omnisendPushLog).orderBy(desc(omnisendPushLog.createdAt)).limit(limit);
}

export async function allCustomerCadence(): Promise<CadenceRow[]> {
  const db = await getDb();
  return db
    .select({
      customerKey: customerMetrics.customerKey,
      email: customerMetrics.email,
      firstName: customerMetrics.firstName,
      lastName: customerMetrics.lastName,
      paidOrdersCount: customerMetrics.paidOrdersCount,
      medianInterpurchaseDays: customerMetrics.medianInterpurchaseDays,
      recencyDays: customerMetrics.recencyDays,
      predictedNextOrderAt: customerMetrics.predictedNextOrderAt,
      reorderStatus: customerMetrics.reorderStatus,
      totalSpent: customerMetrics.totalSpent,
    })
    .from(customerMetrics)
    .orderBy(desc(customerMetrics.totalSpent));
}

export async function listCohorts(range?: { from?: string; to?: string }) {
  const db = await getDb();
  const conds: SQL[] = [];
  // cohort_month is 'YYYY-MM'; lexicographic comparison on the month prefix works.
  if (range?.from) conds.push(gte(cohortRetention.cohortMonth, range.from.slice(0, 7)));
  if (range?.to) conds.push(lte(cohortRetention.cohortMonth, range.to.slice(0, 7)));
  return db
    .select()
    .from(cohortRetention)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(cohortRetention.cohortMonth));
}
