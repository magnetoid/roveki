/** Website behaviour tracking (§ tracking toolkit). Events arrive from the
 * embeddable snippet on the WooCommerce site; identified visitors are linked to
 * a customer by email. Also serves active popups to the snippet. */
import { getDb, getClient } from "@/db";
import { trackingEvents, popups, type Popup } from "@/db/schema";
import { desc, eq, isNotNull } from "drizzle-orm";
import { emailOrNull as normEmail, clean } from "@/lib/normalize";

function pathOf(url?: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).pathname;
  } catch {
    return url.slice(0, 500);
  }
}

export interface TrackEvent {
  visitorId?: string;
  email?: string;
  type: string;
  url?: string;
  productId?: number;
  value?: number;
  name?: string;
  referrer?: string;
  meta?: unknown;
}

export async function storeEvent(e: TrackEvent): Promise<void> {
  const db = await getDb();
  const c = getClient();
  let customerKey: string | null = null;
  const email = normEmail(e.email);
  if (email) {
    const { rows } = await c.query("select customer_key from customer_metrics where customer_key = $1 limit 1", [email]);
    if (rows[0]) customerKey = rows[0].customer_key as string;
  }

  // Link prior anonymous events from this visitor once we know the customer.
  if (customerKey && e.visitorId) {
    await c.query("update tracking_events set customer_key = $1 where visitor_id = $2 and customer_key is null", [
      customerKey,
      e.visitorId,
    ]);
  }

  await db.insert(trackingEvents).values({
    visitorId: e.visitorId?.slice(0, 64) ?? null,
    customerKey,
    type: e.type.slice(0, 40),
    url: e.url?.slice(0, 1000) ?? null,
    path: pathOf(e.url),
    productId: typeof e.productId === "number" ? e.productId : null,
    value: e.value != null && Number.isFinite(e.value) ? String(e.value) : null,
    name: e.name?.slice(0, 300) ?? null,
    referrer: e.referrer?.slice(0, 1000) ?? null,
    meta: (e.meta as object) ?? null,
  });
}

export interface ActivePopup {
  id: number;
  trigger: string;
  triggerValue: number | null;
  title: string;
  body: string | null;
  ctaText: string | null;
  ctaUrl: string | null;
}

export async function listActivePopups(): Promise<ActivePopup[]> {
  const { rows } = await getClient().query(
    `select id, trigger, trigger_value as "triggerValue", title, body, cta_text as "ctaText", cta_url as "ctaUrl"
       from popups where enabled = true order by id desc limit 20`,
    [],
  );
  return rows.map((r) => ({ ...r, triggerValue: r.triggerValue != null ? Number(r.triggerValue) : null })) as ActivePopup[];
}

export interface CustomerEvent {
  type: string;
  path: string | null;
  name: string | null;
  value: string | null;
  createdAt: string | Date | null;
}

/** Recent website events for a customer — feeds the Customer 360 timeline. */
export async function customerEvents(customerKey: string, limit = 30): Promise<CustomerEvent[]> {
  const { rows } = await getClient().query(
    `select type, path, name, value, created_at as "createdAt"
       from tracking_events where customer_key = $1 order by id desc limit $2`,
    [customerKey, limit],
  );
  return rows as unknown as CustomerEvent[];
}

/* ---- Popup management (admin builder) ---- */

export const POPUP_TRIGGERS = ["time", "scroll", "exit_intent", "nth_visit", "cart_value"] as const;
const TRIGGER_SET = new Set<string>(POPUP_TRIGGERS);

export interface PopupInput {
  name: string;
  enabled?: boolean;
  trigger: string;
  triggerValue?: number | null;
  title: string;
  body?: string | null;
  ctaText?: string | null;
  ctaUrl?: string | null;
}

export async function listPopups(): Promise<Popup[]> {
  const db = await getDb();
  return db.select().from(popups).orderBy(desc(popups.id));
}

export async function createPopup(input: PopupInput, userId: number): Promise<Popup> {
  const db = await getDb();
  const [row] = await db
    .insert(popups)
    .values({
      name: clean(input.name, 120) ?? "Popup",
      enabled: input.enabled ?? false,
      trigger: TRIGGER_SET.has(input.trigger) ? input.trigger : "time",
      triggerValue: input.triggerValue != null ? String(input.triggerValue) : null,
      title: clean(input.title, 200) ?? "",
      body: clean(input.body, 1000),
      ctaText: clean(input.ctaText, 60),
      ctaUrl: clean(input.ctaUrl, 500),
      createdBy: userId,
    })
    .returning();
  return row;
}

export async function updatePopup(id: number, input: Partial<PopupInput>): Promise<Popup | null> {
  const db = await getDb();
  const set: Partial<typeof popups.$inferInsert> = { updatedAt: new Date() };
  if (input.name !== undefined) set.name = clean(input.name, 120) ?? "Popup";
  if (input.enabled !== undefined) set.enabled = input.enabled;
  if (input.trigger !== undefined) set.trigger = TRIGGER_SET.has(input.trigger) ? input.trigger : "time";
  if (input.triggerValue !== undefined) set.triggerValue = input.triggerValue != null ? String(input.triggerValue) : null;
  if (input.title !== undefined) set.title = clean(input.title, 200) ?? "";
  if (input.body !== undefined) set.body = clean(input.body, 1000);
  if (input.ctaText !== undefined) set.ctaText = clean(input.ctaText, 60);
  if (input.ctaUrl !== undefined) set.ctaUrl = clean(input.ctaUrl, 500);
  const [row] = await db.update(popups).set(set).where(eq(popups.id, id)).returning();
  return row ?? null;
}

export async function deletePopup(id: number): Promise<boolean> {
  const db = await getDb();
  const rows = await db.delete(popups).where(eq(popups.id, id)).returning({ id: popups.id });
  return rows.length > 0;
}

export interface TrackingAnalytics {
  totals: { events: number; pageviews: number; visitors: number; identified: number };
  /** Authoritative commerce figures from SYNCED Woo orders (not the spoofable
   * client checkout event): paid orders + gross revenue in the window, and how
   * many of those orders are attributable to an identified on-site visitor. */
  commerce: { paidOrders: number; revenue: number; attributedOrders: number };
  byDay: { x: string; y: number }[];
  topPages: { name: string; value: number }[];
  topEvents: { name: string; value: number }[];
  topProducts: { name: string; value: number }[];
  funnel: { label: string; value: number }[];
}

/** Website analytics over the last `days` days, from autocaptured tracking_events. */
export async function getTrackingAnalytics(days = 30): Promise<TrackingAnalytics> {
  const c = getClient();
  const d = Number.isFinite(days) && days > 0 ? Math.min(Math.round(days), 365) : 30;
  const since = "created_at > now() - make_interval(days => $1::int)";

  const totals = (
    await c.query(
      `select count(*)::int events,
              count(*) filter (where type='pageview')::int pageviews,
              count(distinct visitor_id)::int visitors,
              count(distinct customer_key)::int identified
         from tracking_events where ${since}`,
      [d],
    )
  ).rows[0] as { events: number; pageviews: number; visitors: number; identified: number } | undefined;

  const byDay = (
    await c.query(
      `select to_char(date_trunc('day', created_at AT TIME ZONE 'Europe/London'), 'Mon DD') x, count(*)::int y
         from tracking_events where ${since} group by date_trunc('day', created_at AT TIME ZONE 'Europe/London') order by date_trunc('day', created_at AT TIME ZONE 'Europe/London')`,
      [d],
    )
  ).rows;

  const topPages = (
    await c.query(
      `select coalesce(path, '(unknown)') name, count(*)::int value
         from tracking_events where ${since} and type='pageview' group by 1 order by value desc limit 10`,
      [d],
    )
  ).rows;

  const topEvents = (
    await c.query(
      `select type name, count(*)::int value from tracking_events where ${since} group by 1 order by value desc limit 12`,
      [d],
    )
  ).rows;

  const topProducts = (
    await c.query(
      `select coalesce(name, '#'||product_id) name, count(*)::int value
         from tracking_events where ${since} and type='product_view' group by 1 order by value desc limit 10`,
      [d],
    )
  ).rows;

  const f = (
    await c.query(
      `select count(distinct visitor_id) filter (where type='pageview')::int v_view,
              count(distinct visitor_id) filter (where type='product_view')::int v_prod,
              count(distinct visitor_id) filter (where type='add_to_cart')::int v_cart,
              count(distinct visitor_id) filter (where type in ('checkout','checkout_started'))::int v_buy
         from tracking_events where ${since}`,
      [d],
    )
  ).rows[0] as { v_view: number; v_prod: number; v_cart: number; v_buy: number } | undefined;

  // Authoritative commerce: real paid orders from the Woo mirror in the window
  // (revenue can't be inflated by forging a client 'checkout' event). "Attributed"
  // = paid orders whose email matches a visitor identified on-site in the window.
  const com = (
    await c.query(
      `select count(*)::int paid_orders,
              coalesce(sum(total::numeric), 0)::float8 revenue,
              count(*) filter (where email_normalized in (
                select distinct customer_key from tracking_events
                 where customer_key is not null and ${since}
              ))::int attributed_orders
         from woo_orders
        where status in ('completed', 'processing')
          and date_paid is not null
          and date_paid > now() - make_interval(days => $1::int)`,
      [d],
    )
  ).rows[0] as { paid_orders: number; revenue: number; attributed_orders: number } | undefined;

  const num = (v: unknown) => Number(v ?? 0);
  return {
    totals: {
      events: num(totals?.events),
      pageviews: num(totals?.pageviews),
      visitors: num(totals?.visitors),
      identified: num(totals?.identified),
    },
    commerce: {
      paidOrders: num(com?.paid_orders),
      revenue: num(com?.revenue),
      attributedOrders: num(com?.attributed_orders),
    },
    byDay: byDay.map((r) => ({ x: String(r.x), y: num(r.y) })),
    topPages: topPages.map((r) => ({ name: String(r.name), value: num(r.value) })),
    topEvents: topEvents.map((r) => ({ name: String(r.name), value: num(r.value) })),
    topProducts: topProducts.map((r) => ({ name: String(r.name), value: num(r.value) })),
    funnel: [
      { label: "Viewed page", value: num(f?.v_view) },
      { label: "Viewed product", value: num(f?.v_prod) },
      { label: "Added to cart", value: num(f?.v_cart) },
      { label: "Checked out", value: num(f?.v_buy) },
    ],
  };
}

/**
 * Has the website snippet ever reported? `visitor_id` is minted by the embed
 * (localStorage `roveki_vid`) and is null on the only two server-side writers of
 * this table — the landing-page view and submit events — so it is the one
 * column that separates real snippet traffic from our own. EXISTS rather than a
 * count: this runs on a page render, and `tracking_events_visitor_idx` serves it.
 */
export async function hasTrackingSnippetTraffic(): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .select({ id: trackingEvents.id })
    .from(trackingEvents)
    .where(isNotNull(trackingEvents.visitorId))
    .limit(1);
  return rows.length > 0;
}

export async function trackingStats(): Promise<{ events: number; identified: number; visitors: number; last7: number }> {
  const { rows } = await getClient().query(
    `select count(*)::int events,
            count(distinct customer_key)::int identified,
            count(distinct visitor_id)::int visitors,
            count(*) filter (where created_at > now() - interval '7 days')::int last7
       from tracking_events`,
    [],
  );
  const r = rows[0] ?? {};
  return {
    events: Number(r.events ?? 0),
    identified: Number(r.identified ?? 0),
    visitors: Number(r.visitors ?? 0),
    last7: Number(r.last7 ?? 0),
  };
}
