/**
 * Store-Pulse query layer.
 *
 * Eight async functions that power the Overview "Store Pulse" page.
 * All queries run as raw SQL via the shared getClient() helper (same
 * pattern as src/lib/crm/customer-profile.ts).
 *
 * Column-name notes (Drizzle camelCase → snake_case in DB):
 *   woo_orders.createdVia  → created_via
 *   woo_orders.emailNormalized → email_normalized  (used in place of
 *     the non-existent customer_key; woo_orders has no customer_key col)
 *   omnisend_push_log.segmentSlug → segment_slug
 *   omnisend_push_log.tagsAdded  → tags_added
 *   customer_metrics.reorderStatus  → reorder_status
 *   customer_metrics.lifecycleStage → lifecycle_stage
 *   customer_metrics.frequencyBand  → frequency_band
 *   sync_runs.startedAt → started_at
 */
import { getClient } from "@/db";
import { defaultAnalyticsConfig as cfg } from "@/lib/analytics/config";
import { visibleMailboxSql, type MailboxViewer } from "@/lib/email/accounts";
import { cached, windowKey } from "@/lib/cache";
import { htmlToText } from "@/lib/html";
import { isRecomputeRunning } from "@/lib/analytics/recompute";

const PAID = cfg.paidStatuses;

// Store-wide dashboard aggregates re-run on every visit to the force-dynamic home
// page. They change only when a Woo sync/recompute lands, both of which bust the
// "pulse" namespace — so a short TTL is a safe, near-invisible staleness bound.
export const PULSE_TTL = 60;

/** A selected reporting period. `from` inclusive, `to` exclusive. */
export interface PulseWindow {
  from: Date;
  to: Date;
}

/** Bucket size for the trend charts. Passed to date_trunc as a bind param, but
 * whitelisted here too so an arbitrary string can never reach the query. */
export type Grain = "day" | "week" | "month";
export function parseGrain(s?: string | null): Grain {
  return s === "day" || s === "month" ? s : "week";
}

/**
 * Complete-bucket filter for the trend queries (feedback #18). The window edges
 * are arbitrary instants (rolling "last 90 days", or a picker range), so the
 * first bucket held only the tail of its period and the last was the
 * in-progress one — both rendered as misleading dips at the chart edges. Each
 * bucketed query marks a bucket `complete` when it starts at/after the window
 * start AND ends at/before the window end (computed in SQL on the naive London
 * timestamp, where `+ interval` is calendar-correct across DST); only complete
 * buckets are charted. Fallback: a window shorter than one bucket would trim to
 * nothing — show its raw partial buckets instead of an empty chart.
 */
function completeOnly<T extends { complete?: boolean }>(rows: T[]): T[] {
  const full = rows.filter((r) => r.complete);
  return full.length ? full : rows;
}

/* ------------------------------------------------------------------ */
/* KPI cards with sparklines                                           */
/* ------------------------------------------------------------------ */

export async function pulseKpis(win: PulseWindow): Promise<
  {
    key: string;
    label: string;
    value: number;
    current: number;
    prior: number;
    spark: number[];
    money: boolean;
  }[]
> {
  return cached(`pulse:kpis:${windowKey(win.from, win.to)}`, PULSE_TTL, () => pulseKpisUncached(win));
}

async function pulseKpisUncached(win: PulseWindow) {
  const c = getClient();
  const from = win.from.toISOString();
  const to = win.to.toISOString();
  // The immediately-preceding window of equal length, for the delta comparison.
  const priorFrom = new Date(win.from.getTime() - (win.to.getTime() - win.from.getTime())).toISOString();

  const { rows: weeklyRaw } = await c.query(
    `SELECT to_char(date_trunc('week', date_created AT TIME ZONE 'Europe/London'),'YYYY-MM-DD') AS wk,
            coalesce(sum(total::numeric),0)::float8 AS revenue,
            count(*)::int AS orders,
            (date_trunc('week', date_created AT TIME ZONE 'Europe/London') >= $2::timestamptz AT TIME ZONE 'Europe/London'
             AND date_trunc('week', date_created AT TIME ZONE 'Europe/London') + interval '1 week' <= $3::timestamptz AT TIME ZONE 'Europe/London') AS complete
       FROM woo_orders
      WHERE status = ANY($1) AND date_created >= $2 AND date_created < $3
      GROUP BY date_trunc('week', date_created AT TIME ZONE 'Europe/London')
      ORDER BY date_trunc('week', date_created AT TIME ZONE 'Europe/London')`,
    [PAID, from, to],
  );
  // Sparklines show complete weeks only — partial edge weeks read as fake dips.
  const weekly = completeOnly(weeklyRaw as { revenue: number; orders: number; complete?: boolean }[]);

  const { rows: win2 } = await c.query(
    `SELECT
       coalesce(sum(total::numeric) FILTER (WHERE date_created >= $2 AND date_created < $3),0)::float8 AS rev_cur,
       coalesce(sum(total::numeric) FILTER (WHERE date_created >= $4 AND date_created < $2),0)::float8 AS rev_prior,
       count(*) FILTER (WHERE date_created >= $2 AND date_created < $3)::int AS ord_cur,
       count(*) FILTER (WHERE date_created >= $4 AND date_created < $2)::int AS ord_prior
       FROM woo_orders
      WHERE status = ANY($1)
        -- Bound to the union of the prior and current windows. The FILTERs above
        -- already split the two, but without this the scan read EVERY paid order
        -- ever recorded and discarded almost all of them — so a "last 7 days"
        -- dashboard got slower every month the store traded.
        AND date_created >= $4 AND date_created < $3`,
    [PAID, from, to, priorFrom],
  );

  const w = win2[0] as Record<string, number>;
  const revSpark = (weekly as { revenue: number }[]).map((r) => Number(r.revenue));
  const ordSpark = (weekly as { orders: number }[]).map((r) => Number(r.orders));
  const aovCur = w.ord_cur ? w.rev_cur / w.ord_cur : 0;
  const aovPrior = w.ord_prior ? w.rev_prior / w.ord_prior : 0;

  return [
    {
      key: "revenue",
      label: "Revenue",
      value: Number(w.rev_cur),
      current: Number(w.rev_cur),
      prior: Number(w.rev_prior),
      spark: revSpark,
      money: true,
    },
    {
      key: "orders",
      label: "Orders",
      value: Number(w.ord_cur),
      current: Number(w.ord_cur),
      prior: Number(w.ord_prior),
      spark: ordSpark,
      money: false,
    },
    {
      key: "aov",
      label: "Avg order value",
      value: aovCur,
      current: aovCur,
      prior: aovPrior,
      spark: revSpark.map((r, i) => (ordSpark[i] ? r / ordSpark[i] : 0)),
      money: true,
    },
  ];
}

/* ------------------------------------------------------------------ */
/* Revenue + orders trend (weekly buckets over N days)                */
/* ------------------------------------------------------------------ */

export async function revenueOrdersTrend(
  win: PulseWindow,
  grain: Grain = "week",
): Promise<{ x: string; revenue: number; orders: number }[]> {
  const g = parseGrain(grain);
  return cached(`pulse:trend:${g}:${windowKey(win.from, win.to)}`, PULSE_TTL, () =>
    revenueOrdersTrendUncached(win, g),
  );
}

async function revenueOrdersTrendUncached(
  win: PulseWindow,
  g: Grain,
): Promise<{ x: string; revenue: number; orders: number }[]> {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT to_char(date_trunc($4, date_created AT TIME ZONE 'Europe/London'), 'YYYY-MM-DD') AS x,
            coalesce(sum(total::numeric),0)::float8 AS revenue,
            count(*)::int AS orders,
            (date_trunc($4, date_created AT TIME ZONE 'Europe/London') >= $2::timestamptz AT TIME ZONE 'Europe/London'
             AND date_trunc($4, date_created AT TIME ZONE 'Europe/London') + ('1 '||$4)::interval <= $3::timestamptz AT TIME ZONE 'Europe/London') AS complete
       FROM woo_orders
      WHERE status = ANY($1) AND date_created >= $2 AND date_created < $3
      GROUP BY date_trunc($4, date_created AT TIME ZONE 'Europe/London')
      ORDER BY date_trunc($4, date_created AT TIME ZONE 'Europe/London')`,
    [PAID, win.from.toISOString(), win.to.toISOString(), g],
  );
  return completeOnly(rows as { x: string; revenue: number; orders: number; complete?: boolean }[]).map((r) => ({
    x: r.x.slice(5),
    revenue: Number(r.revenue),
    orders: Number(r.orders),
  }));
}

/* ------------------------------------------------------------------ */
/* New vs returning customers (weekly, over N weeks)                  */
/* Uses email_normalized instead of customer_key (woo_orders has no   */
/* customer_key column; email_normalized is the equivalent join key). */
/* ------------------------------------------------------------------ */

export async function newVsReturning(
  win: PulseWindow,
  grain: Grain = "week",
): Promise<{ x: string; new: number; returning: number }[]> {
  const g = parseGrain(grain);
  return cached(`pulse:nvr:${g}:${windowKey(win.from, win.to)}`, PULSE_TTL, () =>
    newVsReturningUncached(win, g),
  );
}

async function newVsReturningUncached(
  win: PulseWindow,
  g: Grain,
): Promise<{ x: string; new: number; returning: number }[]> {
  const c = getClient();
  const { rows } = await c.query(
    `WITH firsts AS (
         SELECT email_normalized, min(date_created) AS first_at
           FROM woo_orders WHERE status = ANY($1) GROUP BY email_normalized
     ),
     o AS (
         SELECT w.email_normalized,
                date_trunc($4, w.date_created AT TIME ZONE 'Europe/London') AS wk,
                (date_trunc($4, w.date_created AT TIME ZONE 'Europe/London') = date_trunc($4, f.first_at AT TIME ZONE 'Europe/London')) AS is_new
           FROM woo_orders w
           JOIN firsts f ON f.email_normalized = w.email_normalized
          WHERE w.status = ANY($1)
            AND w.date_created >= $2 AND w.date_created < $3
            AND w.email_normalized IS NOT NULL
     )
     SELECT to_char(wk,'YYYY-MM-DD') AS x,
            count(DISTINCT email_normalized) FILTER (WHERE is_new)::int AS "new",
            count(DISTINCT email_normalized) FILTER (WHERE NOT is_new)::int AS returning,
            (wk >= $2::timestamptz AT TIME ZONE 'Europe/London'
             AND wk + ('1 '||$4)::interval <= $3::timestamptz AT TIME ZONE 'Europe/London') AS complete
       FROM o GROUP BY wk ORDER BY wk`,
    [PAID, win.from.toISOString(), win.to.toISOString(), g],
  );
  return completeOnly(rows as { x: string; new: number; returning: number; complete?: boolean }[]).map((r) => ({
    x: r.x.slice(5),
    new: Number(r.new),
    returning: Number(r.returning),
  }));
}

/* ------------------------------------------------------------------ */
/* Order status breakdown (all statuses)                              */
/* ------------------------------------------------------------------ */

export async function orderStatusMix(win: PulseWindow): Promise<{ name: string; value: number }[]> {
  return cached(`pulse:statusmix:${windowKey(win.from, win.to)}`, PULSE_TTL, () => orderStatusMixUncached(win));
}

async function orderStatusMixUncached(win: PulseWindow): Promise<{ name: string; value: number }[]> {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT coalesce(status,'unknown') AS name, count(*)::int AS value
       FROM woo_orders WHERE date_created >= $1 AND date_created < $2
      GROUP BY status ORDER BY count(*) DESC`,
    [win.from.toISOString(), win.to.toISOString()],
  );
  return (rows as { name: string; value: number }[]).map((r) => ({
    name: r.name,
    value: Number(r.value),
  }));
}

/* ------------------------------------------------------------------ */
/* Sales channel mix (created_via on paid orders)                     */
/* ------------------------------------------------------------------ */

export async function salesChannelMix(win: PulseWindow): Promise<{ name: string; value: number }[]> {
  return cached(`pulse:channelmix:${windowKey(win.from, win.to)}`, PULSE_TTL, () => salesChannelMixUncached(win));
}

async function salesChannelMixUncached(win: PulseWindow): Promise<{ name: string; value: number }[]> {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT coalesce(nullif(created_via,''),'unknown') AS name, count(*)::int AS value
       FROM woo_orders WHERE status = ANY($1) AND date_created >= $2 AND date_created < $3
      GROUP BY 1 ORDER BY count(*) DESC`,
    [PAID, win.from.toISOString(), win.to.toISOString()],
  );
  return (rows as { name: string; value: number }[]).map((r) => ({
    name: r.name,
    value: Number(r.value),
  }));
}

/* ------------------------------------------------------------------ */
/* Omnisend push log (last 8 entries)                                 */
/* ------------------------------------------------------------------ */

export async function pushActivity(): Promise<
  { segment: string; action: string; tagged: number; status: string; when: string | Date }[]
> {
  return cached("pulse:push", PULSE_TTL, () => pushActivityUncached());
}

async function pushActivityUncached(): Promise<
  { segment: string; action: string; tagged: number; status: string; when: string | Date }[]
> {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT coalesce(segment_slug, '#'||segment_id::text) AS segment,
            action,
            coalesce(tags_added,0)::int AS tagged,
            status,
            created_at AS when
       FROM omnisend_push_log ORDER BY created_at DESC LIMIT 8`,
    [],
  );
  return rows as { segment: string; action: string; tagged: number; status: string; when: string | Date }[];
}

/* ------------------------------------------------------------------ */
/* Risk health snapshot                                               */
/* ------------------------------------------------------------------ */

export async function riskHealth(): Promise<{
  dueReorder: number;
  atRiskVip: number;
  lastSync: string | Date | null;
  lastSyncStatus: string | null;
}> {
  // While a recompute is mid-rebuild, customer_metrics is transiently near-empty;
  // compute fresh but DON'T cache a zeroed snapshot for the TTL (audit 2026-07-25,
  // completing audit #27 — the shield reached getCompanyInsights but not this).
  if (await isRecomputeRunning()) return riskHealthUncached();
  return cached("pulse:risk", PULSE_TTL, () => riskHealthUncached());
}

async function riskHealthUncached(): Promise<{
  dueReorder: number;
  atRiskVip: number;
  lastSync: string | Date | null;
  lastSyncStatus: string | null;
}> {
  const c = getClient();
  const { rows } = await c.query(
    `SELECT
       count(*) FILTER (WHERE reorder_status IN ('overdue','due_soon'))::int AS due,
       count(*) FILTER (WHERE lifecycle_stage = 'At-Risk' AND frequency_band ILIKE '%vip%')::int AS at_risk_vip
       FROM customer_metrics`,
    [],
  );
  const { rows: sync } = await c.query(
    `SELECT started_at, status FROM sync_runs ORDER BY started_at DESC LIMIT 1`,
    [],
  );
  const s = sync[0] as { started_at: string | Date; status: string } | undefined;
  const r = rows[0] as { due: number; at_risk_vip: number };
  return {
    dueReorder: Number(r.due),
    atRiskVip: Number(r.at_risk_vip),
    lastSync: s?.started_at ?? null,
    lastSyncStatus: s?.status ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* Activity feed (orders + notes + tasks + messages, newest first)    */
/* ------------------------------------------------------------------ */

export async function storeActivityFeed(
  limit: number,
  viewer?: MailboxViewer,
  includeOrders = true,
): Promise<{ kind: string; title: string; detail: string | null; ts: string | Date }[]> {
  const c = getClient();
  // The message branch exposes body previews, so it must honour private-mailbox
  // isolation exactly like the inbox/timeline do. No viewer → shared-only (the
  // restrictive, non-leaking default) so this can never surface private mail.
  const v: MailboxViewer = viewer ?? { userId: -1, isAdmin: false };
  const vis = visibleMailboxSql(v, "mailbox_id");
  // Order events are commerce data — omit them for commerce-blind roles (crm/support)
  // so store order numbers/status don't leak into their notifications drawer.
  const orderArm = includeOrders
    ? `(SELECT 'order' AS kind,
             'Order '||coalesce(number, id::text) AS title,
             status AS detail,
             date_created AS ts
        FROM woo_orders WHERE date_created IS NOT NULL ORDER BY date_created DESC LIMIT $1)
     UNION ALL
     `
    : "";
  // Every arm aliases its timestamp AS ts: a UNION takes its column names from
  // the FIRST select, and when the order arm is omitted (commerce-blind roles)
  // the notes arm leads — an unaliased created_at there made `ORDER BY ts` throw.
  // Note/message bodies can be rich-text HTML (TipTap / email). Fetch a wider
  // slice than the preview and strip tags in JS below — truncating first would
  // cut a tag mid-way and surface raw markup like `<p><span…>` in the feed.
  const { rows } = await c.query(
    `${orderArm}(SELECT 'note' AS kind, 'Note' AS title, left(body, 400) AS detail, created_at AS ts FROM notes
       WHERE is_private = false -- personal notes are author-only; this feed is store-wide
       ORDER BY created_at DESC LIMIT $1)
     UNION ALL
     (SELECT 'task', 'Task: '||title, NULL, created_at AS ts FROM tasks ORDER BY created_at DESC LIMIT $1)
     UNION ALL
     (SELECT 'message', channel||' '||direction, left(body, 400), created_at AS ts
        FROM messages WHERE ${vis} ORDER BY created_at DESC LIMIT $1)
     ORDER BY ts DESC LIMIT $1`,
    [limit],
  );
  const feed = rows as { kind: string; title: string; detail: string | null; ts: string | Date }[];
  // Strip HTML from body-derived previews so raw markup never reaches the UI.
  for (const it of feed) {
    if ((it.kind === "note" || it.kind === "message") && it.detail) {
      // Drop any trailing tag the 400-char fetch cut mid-way (no closing ">"),
      // which htmlToText would otherwise pass through as raw markup.
      const text = htmlToText(it.detail).replace(/<[^>]*$/, "").replace(/\s+/g, " ").trim();
      it.detail = text.length > 80 ? `${text.slice(0, 80)}…` : text || null;
    }
  }
  return feed;
}
