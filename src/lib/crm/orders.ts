/**
 * Orders (§CRM) — the imported WooCommerce orders, listed for browsing. Strictly
 * read-only display of synced data (charter: WooCommerce access is READ-ONLY);
 * customer name/company are joined from the CRM tables keyed by normalized email.
 */
import { getClient } from "@/db";
import { cached } from "@/lib/cache";
import { londonDayStart, londonDayAfter } from "@/lib/crm/time-sql";
import { escapeLike } from "./contact-search";

/** Accept a date filter only as a real YYYY-MM-DD calendar date; anything else
 * (typo, junk, hand-edited URL) becomes null rather than a Postgres cast error
 * that would 500 the page. Valid days resolve to LONDON-midnight instants
 * (audit A2 — `::date` promotion compared against UTC midnight, clipping the
 * first/last London hour of the range); `to` becomes the EXCLUSIVE next
 * midnight via londonDayAfter (DST-safe, unlike `+ INTERVAL '1 day'`). */
function windowFrom(raw: string | undefined): string | null {
  const s = raw?.trim();
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  return londonDayStart(s)?.toISOString() ?? null;
}
function windowToExclusive(raw: string | undefined): string | null {
  const s = raw?.trim();
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  return londonDayAfter(s)?.toISOString() ?? null;
}

export interface OrderRow {
  id: number;
  number: string | null;
  status: string | null;
  dateCreated: string | Date | null;
  datePaid: string | Date | null;
  itemsCount: number | null;
  total: string | null;
  refundedTotal: string | null;
  paymentMethod: string | null;
  createdVia: string | null;
  customerKey: string | null; // normalized email → /contacts/[key]
  customerName: string | null;
  company: string | null;
}

export interface ListOrdersOpts {
  q?: string;
  status?: string;
  from?: string;
  to?: string;
  company?: string; // exact company match (Company 360 drill-down)
  excludeStatuses?: string[]; // statuses to hide (Store Pulse orders widget toggles)
  limit?: number;
  offset?: number;
}

/** Shared WHERE across the list + status counts. $1 q, $2 from, $3 to, $4 company
 * ($5 status is appended only by listOrders).
 *
 * The customer-name and company terms are a subquery rather than the OR across
 * `cm`/`cc` they used to be. Postgres cannot push a disjunction through a join,
 * so the old form had to build the join and then filter — a sequential scan of
 * customer_metrics AND customer_contact for every `?q=` on the page. As a
 * subquery it becomes a hashed semi-join evaluated ONCE, and both scans leave
 * the per-row path.
 *
 * `UNION ALL`, not `UNION`: the arms feed an `IN (…)`, which is a semi-join and
 * emits at most one row per order however many times a key appears, so the
 * de-duplication would be pure cost. (The palette and picker lookups in
 * contact-search.ts need plain `UNION` for exactly the opposite reason — their
 * arms feed a join, which can duplicate.)
 *
 * NOTE, and please keep it true: this is a net win only because `listOrders`
 * issues the count and the page query CONCURRENTLY and the uncached count is
 * always the critical path. The page query on its own is slower under this shape
 * for a common term — the hashed subplan has full startup cost and gives up the
 * `woo_orders_created_desc_idx` early exit. If anyone ever caches or removes
 * that count, re-measure this before assuming it is still an improvement.
 *
 * A NULL `o.email_normalized` yields `NULL IN (…)` = NULL, so those orders are
 * excluded by the customer terms — matching the old form, where both LEFT JOINs
 * missed. They can still match on number/email/name, which is the point. */
const MATCH = `
  ($1::text IS NULL
     OR o.number ILIKE '%' || $1 || '%'
     OR o.email_normalized ILIKE '%' || $1 || '%'
     OR TRIM(COALESCE(o.first_name,'') || ' ' || COALESCE(o.last_name,'')) ILIKE '%' || $1 || '%'
     OR o.email_normalized IN (
          SELECT customer_key FROM customer_metrics
           WHERE TRIM(COALESCE(first_name,'') || ' ' || COALESCE(last_name,'')) ILIKE '%' || $1 || '%'
          UNION ALL
          SELECT customer_key FROM customer_contact
           WHERE company ILIKE '%' || $1 || '%'))
  AND ($2::timestamptz IS NULL OR o.date_created >= $2::timestamptz)
  AND ($3::timestamptz IS NULL OR o.date_created < $3::timestamptz)
  AND ($4::text IS NULL OR cc.company = $4)`;

/**
 * A search term short enough to match nearly everything is treated as no term at
 * all. Both other search surfaces (⌘K and the customer picker) already require
 * two characters; /orders did not, and a one-character `q` makes the customer
 * subquery in MATCH match a large fraction of the customer base, inflating the
 * hash it builds. It also matches an unhelpful number of orders.
 *
 * `''` in particular must never reach the SQL: an order with no matching contact
 * evaluates the name term as `'' ILIKE '%' || $1 || '%'`, which is TRUE when $1
 * is empty.
 */
function searchTerm(q?: string): string | null {
  const t = q?.trim() || "";
  if (t.length < 2) return null;
  // ESCAPED HERE, not in MATCH. Every one of the five ILIKE terms above builds
  // its pattern in SQL (`ILIKE '%' || $1 || '%'`) rather than in a template
  // literal, which is why the escapeLike guard — written to scan for `%${…}%` —
  // could not see them and reported all-clear. Unescaped, typing `%` matched
  // every order in the book: five ILIKEs across woo_orders, customer_metrics and
  // customer_contact all true for every row, so /orders claimed 110k results and
  // the customer subquery hashed the entire customer base to do it.
  //
  // After the length test, deliberately: `%` is one character and `\%` is two,
  // so escaping first would let a single wildcard through the "too short to be
  // a search" gate that exists to stop exactly this kind of match-everything.
  return escapeLike(t);
}

export async function listOrders(
  opts: ListOrdersOpts = {},
): Promise<{ rows: OrderRow[]; total: number }> {
  const client = getClient();
  const limit = Math.min(Math.max(Number.isFinite(opts.limit) ? (opts.limit as number) : 50, 1), 200);
  const rawOffset = Number(opts.offset);
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;
  const q = searchTerm(opts.q);
  const status = opts.status?.trim() || null;
  const from = windowFrom(opts.from);
  const to = windowToExclusive(opts.to);
  const company = opts.company?.trim() || null;
  const exclude =
    opts.excludeStatuses && opts.excludeStatuses.length
      ? opts.excludeStatuses.map((s) => s.trim()).filter(Boolean)
      : null;
  // Counted separately rather than with `count(*) OVER ()`. The window function
  // has to compute EVERY matching row before it can answer, which defeats the
  // LIMIT entirely — the page asked for 50 orders and materialised all of them.
  // Issued first so it overlaps the page query rather than adding a round trip.
  const total = client
    .query<{ n: number }>(
      // No `cm` join: since MATCH stopped referencing it, the count needs only
      // woo_orders and (for the $4 company filter) customer_contact.
      `SELECT count(*)::int AS n
         FROM woo_orders o
         LEFT JOIN customer_contact cc ON cc.customer_key = o.email_normalized
        WHERE ${MATCH}
          AND ($5::text IS NULL OR o.status = $5)
          AND ($6::text[] IS NULL OR NOT (o.status = ANY($6)))`,
      [q, from, to, company, status, exclude],
    )
    .then((r) => r.rows[0]?.n ?? 0);
  // Mark the rejection observed so a DB blip doesn't also log an
  // [unhandledRejection] between this line and the `await total` below. NOT
  // `.catch(() => 0)` — that would render a total of 0 for a failed count as if
  // it were real. `await total` still rethrows.
  total.catch(() => {});

  const { rows } = await client.query<OrderRow>(
    `SELECT o.id, o.number, o.status,
            o.date_created AS "dateCreated", o.date_paid AS "datePaid",
            o.items_count AS "itemsCount", o.total,
            o.refunded_total AS "refundedTotal",
            o.payment_method AS "paymentMethod", o.created_via AS "createdVia",
            o.email_normalized AS "customerKey",
            COALESCE(
              NULLIF(TRIM(COALESCE(cm.first_name,'') || ' ' || COALESCE(cm.last_name,'')), ''),
              NULLIF(TRIM(COALESCE(o.first_name,'') || ' ' || COALESCE(o.last_name,'')), ''),
              cm.email, o.email, o.email_normalized
            ) AS "customerName",
            cc.company
       FROM woo_orders o
       LEFT JOIN customer_metrics cm ON cm.customer_key = o.email_normalized
       LEFT JOIN customer_contact cc ON cc.customer_key = o.email_normalized
      WHERE ${MATCH}
        AND ($5::text IS NULL OR o.status = $5)
        AND ($6::text[] IS NULL OR NOT (o.status = ANY($6)))
      -- NULLS LAST is load-bearing, not decorative: date_created IS nullable and
      -- the order-details upsert in woo/sync.ts can leave a skeleton row with no
      -- date. Postgres DESC defaults to NULLS FIRST, so dropping it would move
      -- those rows from the last page to the TOP of page one. The perf win comes
      -- instead from woo_orders_created_desc_idx, which is declared DESC NULLS
      -- LAST so it matches this clause exactly (a default ASC btree read
      -- backwards yields DESC NULLS FIRST and cannot satisfy it).
      ORDER BY o.date_created DESC NULLS LAST, o.id DESC
      LIMIT ${limit} OFFSET ${offset}`,
    [q, from, to, company, status, exclude],
  );
  return { rows, total: await total };
}

/** Per-status counts for the filter chips, honoring the same q/date window
 * (never the status filter itself, so every chip stays visible). */
export async function orderStatusCounts(
  opts: { q?: string; from?: string; to?: string; company?: string } = {},
): Promise<{ status: string; count: number; total: string }[]> {
  const keyOpts = {
    q: opts.q?.trim() || "",
    from: opts.from || "",
    to: opts.to || "",
    company: opts.company?.trim() || "",
  };
  // Filter-scoped counts over synced orders; refreshed on Woo sync (busts "orders").
  return cached(`orders:statusCounts:${JSON.stringify(keyOpts)}`, 120, () => orderStatusCountsUncached(opts));
}

async function orderStatusCountsUncached(
  opts: { q?: string; from?: string; to?: string; company?: string } = {},
): Promise<{ status: string; count: number; total: string }[]> {
  const client = getClient();
  const q = searchTerm(opts.q);
  const from = windowFrom(opts.from);
  const to = windowToExclusive(opts.to);
  const company = opts.company?.trim() || null;
  const { rows } = await client.query<{ status: string; count: number; total: string }>(
    `SELECT o.status, count(*)::int AS count,
            COALESCE(SUM(o.total), 0)::text AS total
       FROM woo_orders o
       LEFT JOIN customer_contact cc ON cc.customer_key = o.email_normalized
      WHERE ${MATCH}
        AND o.status IS NOT NULL
      GROUP BY o.status
      ORDER BY count DESC`,
    [q, from, to, company],
  );
  return rows;
}

export interface OrderItemRow {
  id: number;
  name: string | null;
  sku: string | null;
  quantity: number | null;
  subtotal: string | null;
  total: string | null;
}

export interface OrderDetail extends OrderRow {
  currency: string | null;
  totalTax: string | null;
  shippingTotal: string | null;
  discountTotal: string | null;
  shippingMethod: string | null;
  dateCompleted: string | Date | null;
  couponCodes: string[] | null;
  shipping: Record<string, unknown> | null;
  items: OrderItemRow[];
}

/** One order with its line items — the Company/Orders drill-down detail. */
export async function getOrderDetail(id: number): Promise<OrderDetail | null> {
  const client = getClient();
  const { rows } = await client.query<Omit<OrderDetail, "items">>(
    `SELECT o.id, o.number, o.status, o.currency,
            o.date_created AS "dateCreated", o.date_paid AS "datePaid", o.date_completed AS "dateCompleted",
            o.items_count AS "itemsCount", o.total, o.total_tax AS "totalTax",
            o.shipping_total AS "shippingTotal", o.discount_total AS "discountTotal",
            o.refunded_total AS "refundedTotal", o.shipping_method AS "shippingMethod",
            o.payment_method AS "paymentMethod", o.created_via AS "createdVia",
            o.coupon_codes AS "couponCodes", o.shipping,
            o.email_normalized AS "customerKey",
            COALESCE(
              NULLIF(TRIM(COALESCE(cm.first_name,'') || ' ' || COALESCE(cm.last_name,'')), ''),
              NULLIF(TRIM(COALESCE(o.first_name,'') || ' ' || COALESCE(o.last_name,'')), ''),
              cm.email, o.email, o.email_normalized
            ) AS "customerName",
            cc.company
       FROM woo_orders o
       LEFT JOIN customer_metrics cm ON cm.customer_key = o.email_normalized
       LEFT JOIN customer_contact cc ON cc.customer_key = o.email_normalized
      WHERE o.id = $1`,
    [id],
  );
  const order = rows[0];
  if (!order) return null;
  const { rows: items } = await client.query<OrderItemRow>(
    `SELECT id, name, sku, quantity, subtotal, total FROM woo_order_items WHERE order_id = $1 ORDER BY id`,
    [id],
  );
  return { ...order, items };
}
