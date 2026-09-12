/**
 * The comparisons one contact's numbers need to mean anything.
 *
 * ADR 0011 says every widget explains itself, and "£11,420 lifetime spend" on
 * its own explains nothing — it is large for a solo practitioner and small for a
 * clinic group. `getCustomerProfile()` returns everything ABOUT the contact;
 * this returns the three things AROUND them that the profile has no way to know:
 *
 *   - where their spend sits in the whole book (a percentile, not a p90 bucket),
 *   - what an average order is worth across the store,
 *   - and their own spend by quarter, so the strip's lifetime figures have a
 *     direction as well as a level.
 *
 * It lives beside the profile rather than in `analytics/queries.ts` because all
 * three are per-contact reads on a record page, not store-wide analytics — and
 * because that module is already the hot path for /contacts and /analytics.
 *
 * The quarterly series repeats `recompute.ts`'s spend definition EXACTLY —
 * paid statuses only, ex-VAT line totals, net of that order's refund, folded
 * across merged identities. A quarter strip that did not sum to `total_spent`
 * would be the same class of bug that `crm/alias.ts` was written to end: two
 * panels on one page, disagreeing about the same customer.
 */
import { getClient } from "@/db";
import { customerKeyMatchSql } from "./alias";
import { refundExVatSql } from "@/lib/analytics/config";
import { cached } from "@/lib/cache";
import { isRecomputeRunning } from "@/lib/analytics/recompute";
import { appLocale, appTimeZone } from "@/lib/format";

export interface QuarterSpend {
  /** "2025-07-01" — the quarter's first day, London. Stable sort key. */
  key: string;
  /** "Q3 25" */
  label: string;
  /** Ex-VAT spend in that quarter, net of refunds. */
  total: number;
  /** True for the quarter we are currently inside — it is not finished yet. */
  inProgress: boolean;
  /**
   * How much of the quarter has elapsed, 0..1 (1 for every finished quarter).
   *
   * Carried on the row rather than derived at render time so the caption can
   * pro-rate the in-progress quarter without reading the clock inside a
   * component — and so a test can pin it.
   */
  elapsedShare: number;
}

export interface ProductViewCount {
  productId: number | null;
  name: string | null;
  views: number;
}

export interface ContactContext {
  /** Oldest → newest, up to 5 quarters, gaps filled with zeros. */
  quarters: QuarterSpend[];
  /** Share of contacts with LOWER lifetime spend, 0..1. Null when unrankable. */
  spendRank: number | null;
  /** How many contacts the rank is out of. */
  rankedContacts: number;
  /** Lifetime store-wide average paid order value, ex-VAT. Null when no orders. */
  storeAov: number | null;
  /** product_view events in the last 7 days, busiest first. */
  productViews: ProductViewCount[];
}

const QUARTERS = 5;

function quarterLabel(startIso: string): string {
  const d = new Date(`${startIso}T00:00:00Z`);
  const q = Math.floor(d.getUTCMonth() / 3) + 1;
  return `Q${q} ${String(d.getUTCFullYear()).slice(2)}`;
}

/**
 * Which calendar month `now` falls in, in LONDON.
 *
 * The SQL buckets by `date_trunc('quarter', … AT TIME ZONE 'Europe/London')`, so
 * the keys this function builds have to agree with it. Reading the server's UTC
 * month instead would, for the hour after midnight on the first day of a BST
 * quarter, label the previous quarter as the current one — and the chart would
 * mark the wrong bar as in-progress.
 */
function londonYearMonth(now: Date): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat(appLocale(), {
    timeZone: appTimeZone(),
    year: "numeric",
    month: "numeric",
  }).formatToParts(now);
  return {
    year: Number(parts.find((p) => p.type === "year")?.value ?? now.getUTCFullYear()),
    month: Number(parts.find((p) => p.type === "month")?.value ?? now.getUTCMonth() + 1) - 1,
  };
}

/** The first day of the quarter `back` quarters before the one holding `now`. */
function quarterStartKey(now: Date, back: number): string {
  const { year: y, month: m } = londonYearMonth(now);
  const q = Math.floor(m / 3) - back;
  const year = y + Math.floor(q / 4);
  const month = ((q % 4) + 4) % 4;
  return `${year}-${String(month * 3 + 1).padStart(2, "0")}-01`;
}

/** How far into the current quarter we are, 0..1. Floored so a day-one read
 *  cannot project a quarter's spend off a single order. */
function elapsedShareOfQuarter(now: Date): number {
  const startMs = Date.parse(`${quarterStartKey(now, 0)}T00:00:00Z`);
  const endMs = Date.parse(`${quarterStartKey(now, -1)}T00:00:00Z`);
  const share = (now.getTime() - startMs) / (endMs - startMs);
  return Math.min(1, Math.max(0.08, share));
}

/**
 * Store-wide lifetime average order value, ex-VAT.
 *
 * Derived from `customer_metrics`, so it is the same basis as the contact's own
 * `aov` — comparing a contact's ex-VAT average against an inc-VAT store average
 * would make every contact look cheap. `pulseKpis()` computes an AOV too, but
 * only inside a dashboard date window, which is a different question.
 *
 * Cached, and shielded from a running recompute the same way `spendPercentiles`
 * is: mid-rebuild the base table is transiently near-empty, and caching that
 * zero for the TTL would print "store avg £0" on every contact page.
 */
export async function storeAverageOrderValue(): Promise<number | null> {
  if (await isRecomputeRunning()) return storeAovUncached();
  return cached("analytics:storeAov", 300, () => storeAovUncached());
}

async function storeAovUncached(): Promise<number | null> {
  const { rows } = await getClient().query<{ aov: number | null }>(
    `SELECT (SUM(total_spent::numeric) / NULLIF(SUM(paid_orders_count), 0))::float8 AS aov
       FROM customer_metrics`,
  );
  const v = rows[0]?.aov;
  return v == null || !Number.isFinite(Number(v)) ? null : Number(v);
}

/** Everything the 360's Overview strip needs that the profile cannot supply. */
export async function getContactContext(
  customerKey: string,
  opts: { now?: Date } = {},
): Promise<ContactContext> {
  const client = getClient();
  const now = opts.now ?? new Date();
  const oldest = quarterStartKey(now, QUARTERS - 1);

  const [quarterRows, rankRow, storeAov, viewRows] = await Promise.all([
    client
      .query<{ key: string; total: number }>(
        `WITH paid AS (
           -- refundExVatSql is qualified with "o": woo_order_items joins in
           -- below and its own total column would make the reference ambiguous.
           SELECT o.id, o.date_created, ${refundExVatSql("o")} AS refund_exvat
             FROM woo_orders o
            WHERE ${customerKeyMatchSql("o.email_normalized", "$1")}
              AND o.status IN ('completed','processing')
              AND o.date_created IS NOT NULL
         ),
         spend AS (
           SELECT p.id, p.date_created,
                  GREATEST(COALESCE(SUM(i.total::numeric), 0) - p.refund_exvat, 0) AS ex_vat
             FROM paid p LEFT JOIN woo_order_items i ON i.order_id = p.id
            GROUP BY p.id, p.date_created, p.refund_exvat
         )
         SELECT to_char(date_trunc('quarter', date_created AT TIME ZONE 'Europe/London'), 'YYYY-MM-DD') AS key,
                SUM(ex_vat)::float8 AS total
           FROM spend
          WHERE date_trunc('quarter', date_created AT TIME ZONE 'Europe/London') >= $2::date
          GROUP BY 1
          ORDER BY 1`,
        [customerKey, oldest],
      )
      .then((r) => r.rows),
    client
      .query<{ below: number; total: number; mine: number | null }>(
        `WITH me AS (SELECT total_spent FROM customer_metrics WHERE customer_key = $1)
         SELECT (SELECT COUNT(*)::int FROM customer_metrics m, me
                  WHERE m.total_spent IS NOT NULL AND m.total_spent < me.total_spent) AS below,
                (SELECT COUNT(*)::int FROM customer_metrics WHERE total_spent IS NOT NULL) AS total,
                (SELECT total_spent::float8 FROM me) AS mine`,
        [customerKey],
      )
      .then((r) => r.rows[0] ?? null),
    storeAverageOrderValue(),
    client
      .query<{ productId: number | null; name: string | null; views: number }>(
        `SELECT product_id AS "productId", MAX(name) AS name, COUNT(*)::int AS views
           FROM tracking_events
          WHERE customer_key = $1
            AND type = 'product_view'
            AND created_at > now() - interval '7 days'
          GROUP BY product_id
          ORDER BY views DESC, product_id
          LIMIT 8`,
        [customerKey],
      )
      .then((r) => r.rows),
  ]);

  // Fill the gaps. A quarter with no orders is a real zero — dropping it would
  // compress the strip and hide exactly the gap the reader is looking for.
  const byKey = new Map(quarterRows.map((r) => [r.key, Number(r.total) || 0] as const));
  const current = quarterStartKey(now, 0);
  const elapsed = elapsedShareOfQuarter(now);
  const quarters: QuarterSpend[] = [];
  for (let back = QUARTERS - 1; back >= 0; back--) {
    const key = quarterStartKey(now, back);
    const inProgress = key === current;
    quarters.push({
      key,
      label: quarterLabel(key),
      total: byKey.get(key) ?? 0,
      inProgress,
      elapsedShare: inProgress ? elapsed : 1,
    });
  }

  // A contact with no recorded spend has no rank — "top 100% of contacts" is
  // the shape of that bug, and it would read as a compliment.
  const rankedContacts = Number(rankRow?.total ?? 0);
  const spendRank =
    rankedContacts > 1 && rankRow?.mine != null ? Number(rankRow.below ?? 0) / rankedContacts : null;

  return {
    quarters,
    spendRank,
    rankedContacts,
    storeAov,
    productViews: viewRows.map((r) => ({
      productId: r.productId == null ? null : Number(r.productId),
      name: r.name,
      views: Number(r.views) || 0,
    })),
  };
}
