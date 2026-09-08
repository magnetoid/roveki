import { wooGet, WooError } from "./client";
import { isWooConfigured } from "@/lib/settings/credentials";
import { log } from "@/lib/observability/logger";

/**
 * Lazy order enrichment (read-only). The order LIST and analytics stay on the
 * lean synced `wooOrders` columns; the order DETAIL page calls this to pull the
 * FULL order live from WooCommerce (plus its note history) and render a rich
 * view — variations, billing, refunds breakdown, timeline — with no storage
 * bloat and no schema change. Two GETs only, through the read-only `wooGet`
 * client (the `src/lib/woo/` write-verb charter guard stays satisfied).
 *
 * Never throws to the caller: `fetchOrderDetailSafe` gates on configuration and
 * swallows failures to null, so the page degrades to the DB-only view.
 */

/* ----------------------------- Woo shapes ------------------------------ */

interface WooAddressRaw {
  first_name?: string;
  last_name?: string;
  company?: string;
  address_1?: string;
  address_2?: string;
  city?: string;
  state?: string;
  postcode?: string;
  country?: string;
  email?: string;
  phone?: string;
}

interface WooLineItemMeta {
  key?: string;
  value?: unknown;
  display_key?: string;
  display_value?: unknown;
}

interface WooLineItemFull {
  id: number;
  name?: string;
  sku?: string;
  quantity?: number;
  price?: number | string;
  subtotal?: string;
  total?: string;
  meta_data?: WooLineItemMeta[];
}

export interface WooOrderFull {
  id: number;
  number?: string;
  status?: string;
  currency?: string;
  customer_note?: string;
  transaction_id?: string;
  payment_method_title?: string;
  date_created_gmt?: string | null;
  date_paid_gmt?: string | null;
  date_completed_gmt?: string | null;
  billing?: WooAddressRaw;
  shipping?: WooAddressRaw;
  line_items?: WooLineItemFull[];
  tax_lines?: Array<{ label?: string; tax_total?: string }>;
  fee_lines?: Array<{ name?: string; total?: string }>;
  refunds?: Array<{ id: number; reason?: string; total?: string; date_created_gmt?: string | null }>;
}

export interface WooOrderNote {
  id: number;
  note?: string;
  date_created_gmt?: string | null;
  customer_note?: boolean;
  added_by_user?: boolean;
}

/* --------------------------- view model -------------------------------- */

export interface OrderAddress {
  name: string;
  lines: string[];
  email?: string;
  phone?: string;
}
export interface OrderItemView {
  id: number;
  name: string;
  sku: string | null;
  quantity: number;
  unitPrice: string | null;
  total: string;
  variations: { label: string; value: string }[];
}
export interface OrderRefundView {
  id: number;
  amount: string; // positive
  reason: string | null;
  date: string | null; // ISO
}
export type TimelineKind = "created" | "paid" | "completed" | "customer" | "staff" | "system";
export interface OrderTimelineEntry {
  date: string | null; // ISO
  kind: TimelineKind;
  text: string;
}
export interface OrderDetailView {
  billing: OrderAddress | null;
  shipping: OrderAddress | null;
  customerNote: string | null;
  items: OrderItemView[];
  fees: { name: string; total: string }[];
  taxLines: { label: string; total: string }[];
  refunds: OrderRefundView[];
  timeline: OrderTimelineEntry[];
  paymentTitle: string | null;
  transactionId: string | null;
  datePaid: string | null; // ISO
}

/* ----------------------------- helpers --------------------------------- */

const ORDER_FULL_FIELDS =
  "id,number,status,currency,customer_note,transaction_id,payment_method_title," +
  "date_created_gmt,date_paid_gmt,date_completed_gmt,billing,shipping,line_items," +
  "tax_lines,fee_lines,refunds";

function toIso(s?: string | null): string | null {
  if (!s) return null;
  const hasTz = /z$|[+-]\d\d:?\d\d$/i.test(s); // Woo `_gmt` fields carry no suffix
  const d = new Date(hasTz ? s : s + "Z");
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function stripHtml(s: string): string {
  return s.replace(/<[^>]*>/g, "");
}
function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function address(a?: WooAddressRaw): OrderAddress | null {
  if (!a) return null;
  const name = [a.first_name, a.last_name].filter(Boolean).join(" ").trim();
  const lines = [
    a.company,
    a.address_1,
    a.address_2,
    [a.city, a.state, a.postcode].filter(Boolean).join(" "),
    a.country,
  ]
    .map((l) => (l ?? "").trim())
    .filter(Boolean);
  const email = a.email?.trim() || undefined;
  const phone = a.phone?.trim() || undefined;
  if (!name && lines.length === 0 && !email && !phone) return null;
  return { name, lines, email, phone };
}

function variationsOf(item: WooLineItemFull): { label: string; value: string }[] {
  return (item.meta_data ?? [])
    .filter((m) => m && typeof m.key === "string" && !m.key.startsWith("_"))
    .map((m) => ({
      label: String(m.display_key ?? m.key ?? "").trim(),
      value: decodeEntities(stripHtml(String(m.display_value ?? m.value ?? ""))).trim(),
    }))
    .filter((v) => v.label && v.value);
}

/** Pure: fold a full Woo order + its notes into the render view model. */
export function normalizeOrderDetail(order: WooOrderFull, notes: WooOrderNote[]): OrderDetailView {
  const items: OrderItemView[] = (order.line_items ?? []).map((it) => ({
    id: it.id,
    name: (it.name ?? "").trim() || "Item",
    sku: it.sku?.trim() || null,
    quantity: Number(it.quantity ?? 0),
    unitPrice: it.price != null && String(it.price) !== "" ? String(it.price) : null,
    total: String(it.total ?? "0"),
    variations: variationsOf(it),
  }));

  const refunds: OrderRefundView[] = (order.refunds ?? []).map((r) => ({
    id: r.id,
    amount: String(Math.abs(Number(r.total ?? 0))),
    reason: r.reason?.trim() || null,
    date: toIso(r.date_created_gmt),
  }));

  const fees = (order.fee_lines ?? [])
    .map((f) => ({ name: (f.name ?? "Fee").trim(), total: String(f.total ?? "0") }))
    .filter((f) => Number(f.total) !== 0);

  const taxLines = (order.tax_lines ?? [])
    .map((t) => ({ label: (t.label ?? "Tax").trim(), total: String(t.tax_total ?? "0") }))
    .filter((t) => Number(t.total) !== 0);

  const timeline: OrderTimelineEntry[] = [];
  const created = toIso(order.date_created_gmt);
  if (created) timeline.push({ date: created, kind: "created", text: "Order placed" });
  const paid = toIso(order.date_paid_gmt);
  if (paid) timeline.push({ date: paid, kind: "paid", text: "Payment received" });
  const completed = toIso(order.date_completed_gmt);
  if (completed) timeline.push({ date: completed, kind: "completed", text: "Order completed" });
  for (const n of notes ?? []) {
    const text = decodeEntities(stripHtml(String(n.note ?? ""))).trim();
    if (!text) continue;
    const kind: TimelineKind = n.customer_note ? "customer" : n.added_by_user ? "staff" : "system";
    timeline.push({ date: toIso(n.date_created_gmt), kind, text });
  }
  // Newest first; undated entries sink to the bottom.
  timeline.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));

  return {
    billing: address(order.billing),
    shipping: address(order.shipping),
    customerNote: order.customer_note?.trim() || null,
    items,
    fees,
    taxLines,
    refunds,
    timeline,
    paymentTitle: order.payment_method_title?.trim() || null,
    transactionId: order.transaction_id?.trim() || null,
    datePaid: paid,
  };
}

/**
 * Budget for the LIVE enrichment on the order page. The sync default (5 attempts
 * × 60s + backoff ≈ 5 minutes) belongs to background jobs; on a render path a
 * hanging store — one that accepts the connection and never answers — would block
 * the page past the platform's function limit, so the user gets a hard timeout
 * instead of the DB-only view this code promises. Fail fast and degrade.
 */
const PAGE_BUDGET = { retries: 1, baseDelayMs: 300, timeoutMs: 5_000 };

/** Fetch + normalize. Throws WooError on a missing order or transport failure. */
export async function fetchOrderDetail(id: number): Promise<OrderDetailView> {
  const [orderPage, notes] = await Promise.all([
    wooGet<WooOrderFull>("orders", { include: String(id), _fields: ORDER_FULL_FIELDS }, PAGE_BUDGET),
    // A restricted store may 401 the notes endpoint — degrade to no timeline
    // rather than failing the whole enriched view.
    wooGet<WooOrderNote>(`orders/${id}/notes`, {}, PAGE_BUDGET).catch(() => ({ data: [] as WooOrderNote[], total: 0, totalPages: 1, hasTotalPages: false })),
  ]);
  const order = orderPage.data[0];
  if (!order) throw new WooError(`order ${id} not found`, 404);
  return normalizeOrderDetail(order, notes.data ?? []);
}

/** Never-throws wrapper for the page: null when Woo is unconfigured or the live
 * fetch fails, so the detail page falls back to the DB-only view (charter:
 * external-dependency features degrade gracefully rather than break). */
export async function fetchOrderDetailSafe(id: number): Promise<OrderDetailView | null> {
  if (!(await isWooConfigured())) return null;
  try {
    // Hard wall-clock deadline on top of the per-request budget: whatever goes
    // wrong out there, the page renders. A platform timeout can't be caught, so
    // this must never be the thing that decides how long the render takes.
    return await Promise.race([
      fetchOrderDetail(id),
      new Promise<null>((resolve) => {
        const t = setTimeout(() => resolve(null), 12_000);
        // Don't hold the process open just to run out a deadline nobody's waiting on.
        (t as unknown as { unref?: () => void }).unref?.();
      }),
    ]);
  } catch (err) {
    log.warn("orders", "live order detail fetch failed", {
      orderId: id,
      err: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
