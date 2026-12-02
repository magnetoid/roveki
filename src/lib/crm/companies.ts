/**
 * Companies (§CRM) — clinics / businesses recovered from imported WooCommerce
 * order billing (customer_contact.company). Aggregates the CRM customers that
 * share a company so staff can see and work an account as a whole. Populated
 * automatically from imported data; no manual entry.
 *
 * Raw SQL by design (ADR 0024): every function here is an aggregation — GROUP BY
 * / HAVING rollups, a count-over-subquery, and the UNION ALL account activity
 * feed. These stay raw SQL permanently; drizzle is for row-level CRUD.
 */
import { getClient } from "@/db";
import { londonDayStart, londonDayAfter } from "@/lib/crm/time-sql";
import { htmlToText } from "@/lib/html";
import { channelLabel } from "@/lib/channels";
import { cached } from "@/lib/cache";
import { isRecomputeRunning } from "@/lib/analytics/recompute";
import type { ActionEvent } from "@/lib/crm/action-history";
import { escapeLike } from "./contact-search";

export interface CompanyRow {
  name: string;
  contacts: number;
  totalSpent: string;
  orders: number;
  /** Paid orders only (completed/processing) — the correct AOV denominator for
   * totalSpent, which is paid net spend (audit #21). */
  paidOrders: number;
  lastOrderAt: string | Date | null;
  city: string | null;
  country: string | null;
}

export interface CompanyFilter {
  q?: string;
  from?: string;
  to?: string;
  country?: string;
  /** "yes" → only companies with at least one order. */
  hasOrders?: string;
  sort?: string;
  dir?: "asc" | "desc";
}

/** Whitelist of sortable columns → the SQL expression (never interpolate raw
 * user input into ORDER BY). */
const COMPANY_SORTS: Record<string, string> = {
  totalSpent: `"totalSpent"`,
  contacts: "contacts",
  orders: "orders",
  lastOrderAt: `"lastOrderAt"`,
  name: "cc.company",
};

/** Shared WHERE (q, country) + HAVING (date window, hasOrders) so list + count
 * always agree on which companies match. `$1` q, `$2` from, `$3` to, `$4` country,
 * `$5` hasOrders ("yes"|null). */
const COMPANY_FILTER_SQL = {
  where: `cc.company IS NOT NULL AND TRIM(cc.company) <> ''
        AND ($1::text IS NULL OR cc.company ILIKE '%' || $1 || '%')
        AND ($4::text IS NULL OR EXISTS (
              SELECT 1 FROM customer_contact cc2
               WHERE cc2.company = cc.company AND cc2.country = $4))`,
  having: `($2::timestamptz IS NULL OR MAX(cm.last_order_at) >= $2::timestamptz)
        AND ($3::timestamptz IS NULL OR MAX(cm.last_order_at) < $3::timestamptz)
        AND ($5::text IS NULL OR COALESCE(SUM(cm.orders_count), 0) > 0)`,
} as const;

/** The company search term, escaped so `%` and `_` are literal characters
 * rather than wildcards. Shared by the list and the count so they cannot
 * disagree about what matches. */
function companySearchTerm(q?: string): string | null {
  const t = q?.trim() || "";
  return t ? escapeLike(t) : null;
}

function companyFilterParams(opts: CompanyFilter): [string | null, string | null, string | null, string | null, string | null] {
  return [
    // Escaped: `where` builds its pattern in SQL (`ILIKE '%' || $1 || '%'`), a
    // shape the escapeLike guard could not see, so `?q=%` listed every company
    // in the store and `?q=_` every company with a non-empty name.
    companySearchTerm(opts.q),
    // London-midnight instants (audit A2); `to` exclusive via londonDayAfter.
    londonDayStart(opts.from)?.toISOString() ?? null,
    londonDayAfter(opts.to)?.toISOString() ?? null,
    opts.country?.trim() || null,
    opts.hasOrders === "yes" ? "yes" : null,
  ];
}

/** A company matches the date window when its most recent member order
 * (MAX last_order_at) falls inside it — i.e. accounts active in the period. */
export async function listCompanies(opts: CompanyFilter & { limit?: number } = {}): Promise<CompanyRow[]> {
  const client = getClient();
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500);
  const sortExpr = COMPANY_SORTS[opts.sort ?? ""] ?? COMPANY_SORTS.totalSpent;
  const dir = opts.dir === "asc" ? "ASC" : "DESC";
  const { rows } = await client.query<CompanyRow>(
    `SELECT cc.company AS name,
            count(DISTINCT cc.customer_key)::int AS contacts,
            COALESCE(SUM(cm.total_spent), 0) AS "totalSpent",
            COALESCE(SUM(cm.orders_count), 0)::int AS orders,
            COALESCE(SUM(cm.paid_orders_count), 0)::int AS "paidOrders",
            MAX(cm.last_order_at) AS "lastOrderAt",
            MAX(cc.city) AS city,
            MAX(cc.country) AS country
       FROM customer_contact cc
       LEFT JOIN customer_metrics cm ON cm.customer_key = cc.customer_key
      WHERE ${COMPANY_FILTER_SQL.where}
      GROUP BY cc.company
     HAVING ${COMPANY_FILTER_SQL.having}
      ORDER BY ${sortExpr} ${dir} NULLS LAST
      LIMIT ${limit}`,
    companyFilterParams(opts),
  );
  return rows;
}

export async function companyCount(opts: CompanyFilter = {}): Promise<number> {
  const client = getClient();
  const { rows } = await client.query(
    `SELECT count(*)::int AS n FROM (
       SELECT cc.company
         FROM customer_contact cc
         LEFT JOIN customer_metrics cm ON cm.customer_key = cc.customer_key
        WHERE ${COMPANY_FILTER_SQL.where}
        GROUP BY cc.company
       HAVING ${COMPANY_FILTER_SQL.having}
     ) t`,
    companyFilterParams(opts),
  );
  return (rows[0] as { n?: number })?.n ?? 0;
}

/** Distinct countries present on company contacts, most-common first — powers the
 * Companies country filter. */
export async function listCompanyCountries(): Promise<string[]> {
  const client = getClient();
  const { rows } = await client.query<{ country: string }>(
    `SELECT cc.country AS country
       FROM customer_contact cc
      WHERE cc.company IS NOT NULL AND TRIM(cc.company) <> ''
        AND cc.country IS NOT NULL AND TRIM(cc.country) <> ''
      GROUP BY cc.country
      ORDER BY count(*) DESC, cc.country ASC
      LIMIT 100`,
  );
  return rows.map((r) => r.country);
}

export interface CompanyContact {
  customerKey: string;
  name: string;
  email: string | null;
  /** Practitioner type kept by hand on the profile (clinic, prescriber, nurse …). */
  customerType: string | null;
  /** Derived purchase cadence: one_time | occasional | regular | frequent_vip.
   * Set by the recompute label pass, so it is null until one has run. */
  frequencyBand: string | null;
  totalSpent: string | null;
  orders: number | null;
  lastOrderAt: string | Date | null;
  phone: string | null;
}

export interface CompanyDetail extends CompanyRow {
  members: CompanyContact[];
}

export async function getCompany(name: string): Promise<CompanyDetail | null> {
  const client = getClient();
  const { rows: agg } = await client.query<CompanyRow & { contacts: number; companyName: string | null }>(
    `SELECT count(DISTINCT cc.customer_key)::int AS contacts,
            MAX(cc.company) AS "companyName",
            COALESCE(SUM(cm.total_spent), 0) AS "totalSpent",
            COALESCE(SUM(cm.orders_count), 0)::int AS orders,
            COALESCE(SUM(cm.paid_orders_count), 0)::int AS "paidOrders",
            MAX(cm.last_order_at) AS "lastOrderAt",
            MAX(cc.city) AS city, MAX(cc.country) AS country
       FROM customer_contact cc
       LEFT JOIN customer_metrics cm ON cm.customer_key = cc.customer_key
      WHERE lower(trim(cc.company)) = lower(trim($1))`,
    [name],
  );
  const a = agg[0];
  if (!a || a.contacts === 0) return null;

  const { rows: members } = await client.query<CompanyContact>(
    `SELECT cc.customer_key AS "customerKey",
            COALESCE(
              NULLIF(TRIM(COALESCE(cm.first_name,'') || ' ' || COALESCE(cm.last_name,'')), ''),
              cc.name, cm.email, cc.customer_key
            ) AS name,
            cm.email, cp.customer_type AS "customerType",
            cm.frequency_band AS "frequencyBand",
            cm.total_spent AS "totalSpent", cm.orders_count AS orders,
            cm.last_order_at AS "lastOrderAt", cc.phone
       FROM customer_contact cc
       LEFT JOIN customer_metrics cm ON cm.customer_key = cc.customer_key
       LEFT JOIN customer_profile cp ON cp.customer_key = cc.customer_key
      WHERE lower(trim(cc.company)) = lower(trim($1))
      -- NULLS LAST is load-bearing HERE, unlike everywhere else this column is
      -- sorted. total_spent is NOT NULL, so the elsewhere-identical clause is a
      -- no-op that only defeats the index (and has been removed) — but this reads
      -- it through a LEFT JOIN, and a contact with no metrics row at all yields
      -- NULL. Postgres sorts NULLs FIRST under plain DESC, so dropping it would
      -- put every contact the store has never seen ABOVE the company's biggest
      -- spender. The company panel is a list of who matters; that inverts it.
      ORDER BY cm.total_spent DESC NULLS LAST`,
    [name],
  );

  return {
    name: a.companyName ?? name,
    contacts: a.contacts,
    totalSpent: a.totalSpent,
    orders: a.orders,
    paidOrders: a.paidOrders,
    lastOrderAt: a.lastOrderAt,
    city: a.city,
    country: a.country,
    members,
  };
}

export interface CompanyInsights {
  predictedClv: string; // summed 12-month forecast across members
  avgChurnRisk: number | null; // 0-100, averaged over members with a score
  /** How many members actually carry that score. AVG ignores NULLs, so without
   * the denominator "44%" over 1 of 4 contacts reads as the whole account. */
  scoredContacts: number;
  openTasks: number;
  openComplaints: number;
  /** Exactly 12 continuous London months, oldest first, zero-filled — a quiet
   * month is a zero bar, never a missing one that would misdate the axis. */
  revenueByMonth: { month: string; revenue: number; orders: number }[]; // inc-VAT
  topProducts: { name: string; value: number }[];
  /** Top brands plus a real residual bucket, so the segments sum to total
   * product spend and a proportion bar over them is a true 100%. */
  brandMix: { label: string; value: number }[];
  activity: ActionEvent[]; // newest-first, shared items only (no private notes/mailboxes)
}

/** Account-level rollups across every contact sharing the company string, plus
 * the natively company-addressable sources (deals.company_name, company notes). */
export async function getCompanyInsights(
  name: string,
  opts: { orders?: boolean } = {},
): Promise<CompanyInsights> {
  // With the Online store off the activity feed leaves its order arm out.
  const orders = opts.orders !== false;
  // Company rollups over customer_metrics/orders — refreshed on recompute/sync
  // (busts "company"). Keyed by company name. While a recompute is mid-rebuild,
  // customer_metrics can be transiently near-empty; compute fresh but DON'T cache
  // then, so a zeroed snapshot isn't pinned for the whole 180s TTL (audit #27).
  if (await isRecomputeRunning()) return getCompanyInsightsUncached(name, orders);
  const key = orders ? `company:insights:${name}` : `company:insights:${name}:no-orders`;
  return cached(key, 180, () => getCompanyInsightsUncached(name, orders));
}

/** Brand segments drawn as one proportion bar before the tail is folded away. */
const BRAND_MIX_TOP = 4;

/**
 * Keep the biggest brands and SUM the rest into one explicit remainder, so the
 * segments add up to total product spend.
 *
 * Folding a single leftover brand into "Other (1 brand)" hides a name to say
 * nothing new, so a list only one over the cap is left whole.
 */
function foldBrandTail(rows: { label: string; value: number }[]): { label: string; value: number }[] {
  if (rows.length <= BRAND_MIX_TOP + 1) return rows;
  const tail = rows.slice(BRAND_MIX_TOP);
  const value = tail.reduce((sum, r) => sum + (Number(r.value) || 0), 0);
  return [...rows.slice(0, BRAND_MIX_TOP), { label: `Other (${tail.length} brands)`, value }];
}

async function getCompanyInsightsUncached(name: string, includeOrders: boolean): Promise<CompanyInsights> {
  const client = getClient();
  // Case/whitespace-insensitive to match the company HEADER aggregation
  // (getCompany uses lower(trim(company))); an exact `company = $1` made every
  // money panel a strict subset of the header (audit #11).
  const MEMBERS = `SELECT customer_key FROM customer_contact WHERE lower(trim(company)) = lower(trim($1))`;

  const pKpis = client.query<{
    predictedClv: string;
    avgChurnRisk: number | null;
    scoredContacts: number;
    openTasks: number;
    openComplaints: number;
  }>(
    `SELECT COALESCE(SUM(cm.predicted_clv), 0) AS "predictedClv",
            ROUND(AVG(cm.churn_risk))::int AS "avgChurnRisk",
            -- count() of a nullable column = the rows AVG actually averaged.
            count(cm.churn_risk)::int AS "scoredContacts",
            (SELECT count(*)::int FROM tasks t
              WHERE t.customer_key IN (${MEMBERS}) AND t.status <> 'completed') AS "openTasks",
            (SELECT count(*)::int FROM complaints c
              WHERE c.customer_key IN (${MEMBERS}) AND c.status = 'open') AS "openComplaints"
       FROM customer_metrics cm WHERE cm.customer_key IN (${MEMBERS})`,
    [name],
  );

  // LEFT JOINed onto a generated month spine rather than GROUP BY alone: a
  // bare GROUP BY emits no row for a month with zero orders, so a 12-bar strip
  // drawn from it silently drops the quiet months and shifts every label onto
  // the wrong month. The spine makes "no orders" a zero bar, which is the truth.
  const pRevenue = client.query<{ month: string; revenue: number; orders: number }>(
    `WITH spine AS (
       SELECT to_char(m, 'YYYY-MM') AS month
         FROM generate_series(
                date_trunc('month', now() AT TIME ZONE 'Europe/London') - interval '11 months',
                date_trunc('month', now() AT TIME ZONE 'Europe/London'),
                interval '1 month') AS m
     ), actual AS (
       SELECT to_char(date_trunc('month', o.date_created AT TIME ZONE 'Europe/London'), 'YYYY-MM') AS month,
              COALESCE(SUM(o.total), 0)::float AS revenue,
              count(*)::int AS orders
         FROM woo_orders o
        WHERE o.email_normalized IN (${MEMBERS})
          AND o.status IN ('completed','processing')
          AND o.date_created >= ((date_trunc('month', now() AT TIME ZONE 'Europe/London') - interval '11 months') AT TIME ZONE 'Europe/London')
        GROUP BY 1
     )
     SELECT s.month,
            COALESCE(a.revenue, 0)::float AS revenue,
            COALESCE(a.orders, 0)::int AS orders
       FROM spine s LEFT JOIN actual a ON a.month = s.month
      ORDER BY s.month`,
    [name],
  );

  const pProducts = client.query<{ name: string; value: number }>(
    `SELECT s.product_name AS name, SUM(s.total_spent)::float AS value
       FROM customer_product_stats s
      WHERE s.customer_key IN (${MEMBERS}) AND s.product_name IS NOT NULL
      GROUP BY 1 ORDER BY 2 DESC NULLS LAST LIMIT 10`,
    [name],
  );

  // Every brand, not a top-6 slice: the page draws these as ONE proportion bar,
  // and a bar over a truncated list normalises to that list's subtotal — so a
  // long-tail account read 58% for a brand that is 31% of its actual spend. The
  // tail is folded into a real residual below. The NULL-brand bucket is named
  // "Unbranded" so it cannot be mistaken for that residual.
  const pBrands = client.query<{ label: string; value: number }>(
    `SELECT COALESCE(NULLIF(p.brand, ''), 'Unbranded') AS label, SUM(s.total_spent)::float AS value
       FROM customer_product_stats s
       LEFT JOIN woo_products p ON p.id = s.product_id
      WHERE s.customer_key IN (${MEMBERS})
      GROUP BY 1 ORDER BY 2 DESC NULLS LAST, 1`,
    [name],
  );

  // One newest-first feed across the account. Privacy: private notes and
  // private-mailbox email stay out — this page is visible to every role.
  const pActivity = client.query<{
    id: string;
    ts: string | Date | null;
    kind: ActionEvent["kind"];
    title: string;
    detail: string | null;
    extra: string | null;
    actor: string | null;
  }>(
    `SELECT * FROM (
       SELECT 'order-' || o.id AS id, o.date_created AS ts, 'order' AS kind,
              COALESCE(o.number, o.id::text) AS title, o.total::text AS detail,
              o.status AS extra, NULL AS actor
         FROM woo_orders o WHERE $2::boolean AND o.email_normalized IN (${MEMBERS})
       UNION ALL
       SELECT 'note-' || n.id, n.created_at, 'note', 'Note', left(n.body, 400), NULL, u.name
         FROM notes n LEFT JOIN users u ON u.id = n.author_id
        WHERE n.is_private = false
          AND (n.customer_key IN (${MEMBERS}) OR (n.entity_type = 'company' AND n.entity_id = $1))
       UNION ALL
       SELECT 'deal-' || d.id, d.created_at, 'deal', d.title, d.stage, NULL, u.name
         FROM deals d LEFT JOIN users u ON u.id = d.owner_id
        WHERE d.company_name = $1 OR d.customer_key IN (${MEMBERS})
       UNION ALL
       SELECT 'msg-' || m.id, m.created_at,
              CASE WHEN m.direction = 'in' THEN 'message_in' ELSE 'message' END,
              m.channel, left(COALESCE(NULLIF(m.subject, ''), m.body), 200), NULL, NULL
         FROM messages m
        WHERE m.customer_key IN (${MEMBERS}) AND m.mailbox_id IS NULL
       UNION ALL
       SELECT 'task-' || t.id, t.created_at,
              CASE WHEN t.status = 'completed' THEN 'task_done' ELSE 'task' END,
              t.title, NULL, t.status, u.name
         FROM tasks t LEFT JOIN users u ON u.id = t.created_by
        WHERE t.customer_key IN (${MEMBERS})
     ) e WHERE e.ts IS NOT NULL
     ORDER BY e.ts DESC LIMIT 30`,
    [name, includeOrders],
  );

  const [kpis, revenue, products, brands, activity] = await Promise.all([
    pKpis, pRevenue, pProducts, pBrands, pActivity,
  ]);

  const k = kpis.rows[0];
  const events: ActionEvent[] = activity.rows.map((r) => {
    const ts = r.ts ? new Date(r.ts).toISOString() : "";
    switch (r.kind) {
      case "order":
        return { id: r.id, ts, kind: r.kind, title: `Order #${r.title}`, detail: [r.detail, r.extra].filter(Boolean).join(" · "), actor: null };
      case "note":
        return { id: r.id, ts, kind: r.kind, title: "Note", detail: htmlToText(r.detail ?? ""), actor: r.actor };
      case "deal":
        return { id: r.id, ts, kind: r.kind, title: `Deal: ${r.title}`, detail: r.detail, actor: r.actor };
      case "message":
      case "message_in":
        return {
          id: r.id, ts, kind: r.kind,
          title: `${r.kind === "message_in" ? "Received" : "Sent"} ${channelLabel(r.title)}`,
          detail: r.title === "email" ? htmlToText(r.detail ?? "") : r.detail,
          actor: null,
        };
      default: // task | task_done
        return { id: r.id, ts, kind: r.kind, title: `Task: ${r.title}`, detail: r.extra === "completed" ? "Completed" : r.extra, actor: r.actor };
    }
  });

  return {
    predictedClv: k?.predictedClv ?? "0",
    avgChurnRisk: k?.avgChurnRisk ?? null,
    scoredContacts: k?.scoredContacts ?? 0,
    openTasks: k?.openTasks ?? 0,
    openComplaints: k?.openComplaints ?? 0,
    revenueByMonth: revenue.rows,
    topProducts: products.rows,
    brandMix: foldBrandTail(brands.rows),
    activity: events,
  };
}
