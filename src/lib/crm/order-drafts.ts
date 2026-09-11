/**
 * Order drafts / quotes (orders program piece 2a). CRM-side order assembly:
 * line items + optional customer/deal link + a coupon to pass through. Charter-
 * safe — nothing here writes to the store; "Send payment link" (piece 2b) will
 * turn a draft into a native pending Woo order via the WP action channel.
 */
import { z } from "zod";
import { eq, and, or, ne, lt, isNull, isNotNull, desc, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { orderDrafts, orderDraftItems, customerContact } from "@/db/schema";
import { money } from "@/lib/crm/deals";

// 'sending' is the transient claim state while a store order is being created
// (see claimDraftForSend) — internal, not user-settable.
export const DRAFT_STATUSES = ["draft", "sending", "sent", "paid", "cancelled", "expired"] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];
/** Statuses a user may set through the API — excludes the internal 'sending'. */
export const USER_DRAFT_STATUSES = ["draft", "sent", "paid", "cancelled", "expired"] as const;

/** Ceilings that keep a typo out of the database. The `money()` column is
 * numeric(12,2), so an unbounded price doesn't just make a silly quote — it
 * overflows the column and fails the whole write. */
const MAX_UNIT_AMOUNT = 1_000_000;
const MAX_QUANTITY = 100_000;

export const draftItemSchema = z.object({
  productId: z.number().int().nullish(),
  variationId: z.number().int().nullish(),
  name: z.string().nullish(),
  sku: z.string().nullish(),
  quantity: z.number().int().positive().max(MAX_QUANTITY).default(1),
  unitAmount: z
    .union([z.number(), z.string()])
    .nullish()
    .refine(
      (v) => {
        if (v == null || v === "") return true;
        const n = Number(v);
        return Number.isFinite(n) && n >= 0 && n <= MAX_UNIT_AMOUNT;
      },
      { message: `Unit price must be between 0 and ${MAX_UNIT_AMOUNT.toLocaleString()}.` },
    ),
});
/** Customer address carried onto the created order. Optional and free-form-ish:
 * WooCommerce accepts a partial address, and its only job here is to make the
 * order complete and give tax a customer to be calculated against. */
export const draftAddressSchema = z.object({
  first_name: z.string().max(100).nullish(),
  last_name: z.string().max(100).nullish(),
  company: z.string().max(150).nullish(),
  address_1: z.string().max(200).nullish(),
  address_2: z.string().max(200).nullish(),
  city: z.string().max(100).nullish(),
  state: z.string().max(100).nullish(),
  postcode: z.string().max(30).nullish(),
  country: z.string().max(2).nullish(), // ISO-3166 alpha-2, as WooCommerce expects
  phone: z.string().max(40).nullish(),
});
export type DraftAddress = z.infer<typeof draftAddressSchema>;

export const draftSchema = z.object({
  customerKey: z.string().nullish(),
  companyName: z.string().nullish(),
  dealId: z.number().int().nullish(),
  currency: z.string().nullish(),
  couponCode: z.string().nullish(),
  /** Delivery line the operator chose (usually one of the store's own rates).
   * Both together or neither — a label with no amount would quote a charge we
   * can't put a number on, and an amount with no label is unexplainable to the
   * customer on their order. */
  shippingLabel: z.string().max(120).nullish(),
  shippingAmount: z
    .union([z.number(), z.string()])
    .nullish()
    .refine(
      (v) => {
        if (v == null || v === "") return true;
        const n = Number(v);
        return Number.isFinite(n) && n >= 0 && n <= MAX_UNIT_AMOUNT;
      },
      { message: `Delivery cost must be between 0 and ${MAX_UNIT_AMOUNT.toLocaleString()}.` },
    ),
  shippingAddress: draftAddressSchema.nullish(),
  note: z.string().nullish(),
  customerNote: z.string().nullish(),
  ownerId: z.number().int().nullish(),
  items: z.array(draftItemSchema).optional(),
});

export interface DraftItemInput {
  productId?: number | null;
  variationId?: number | null;
  name?: string | null;
  sku?: string | null;
  quantity: number;
  unitAmount?: number | string | null;
}
export interface DraftInput {
  customerKey?: string | null;
  companyName?: string | null;
  dealId?: number | null;
  currency?: string | null;
  couponCode?: string | null;
  shippingLabel?: string | null;
  shippingAmount?: number | string | null;
  shippingAddress?: DraftAddress | null;
  note?: string | null;
  customerNote?: string | null;
  ownerId?: number | null;
  items?: DraftItemInput[];
}

export interface DraftItemView {
  id: number;
  productId: number | null;
  variationId: number | null;
  name: string | null;
  sku: string | null;
  quantity: number;
  unitAmount: string | null;
  lineTotal: number;
}
export interface DraftView {
  id: number;
  status: DraftStatus;
  customerKey: string | null;
  customerName: string | null;
  companyName: string | null;
  dealId: number | null;
  currency: string | null;
  couponCode: string | null;
  shippingLabel: string | null;
  shippingAmount: string | null;
  shippingAddress: DraftAddress | null;
  note: string | null;
  customerNote: string | null;
  wooOrderId: number | null;
  payUrl: string | null;
  ownerId: number | null;
  createdBy: number;
  createdAt: Date | null;
  updatedAt: Date | null;
  sentAt: Date | null;
  items: DraftItemView[];
  itemCount: number;
  /** Goods only — the sum of the line items. */
  goodsTotal: number;
  /** What the customer is quoted: goods + delivery. This is the figure that must
   * match the pay-link, so every surface that shows "the quote is worth X" uses it. */
  total: number;
}

/** Sum of quantity × unit price across the lines (major-currency units). */
export function draftTotal(items: { quantity: number; unitAmount?: number | string | null }[]): number {
  return items.reduce((sum, it) => {
    const unit = typeof it.unitAmount === "string" ? Number(it.unitAmount) : (it.unitAmount ?? 0);
    const q = Number(it.quantity) || 0;
    return sum + (Number.isFinite(unit) ? unit : 0) * q;
  }, 0);
}

/** Goods + delivery. Kept in one place so a quote, the board and the pipeline
 * figure can never disagree about what a draft is worth. */
export function draftGrandTotal(
  items: { quantity: number; unitAmount?: number | string | null }[],
  shippingAmount?: number | string | null,
): number {
  const ship = typeof shippingAmount === "string" ? Number(shippingAmount) : (shippingAmount ?? 0);
  return draftTotal(items) + (Number.isFinite(ship) ? ship : 0);
}

/** Coerce API line items into the row shape; drops blank lines (no product and no name). */
function itemRows(draftId: number, items: DraftItemInput[] | undefined) {
  return (items ?? [])
    .filter((it) => it.productId != null || (it.name && it.name.trim()))
    .map((it) => ({
      draftId,
      productId: it.productId ?? null,
      variationId: it.variationId ?? null,
      name: it.name?.trim() || null,
      sku: it.sku?.trim() || null,
      quantity: Math.max(1, Math.floor(Number(it.quantity) || 1)),
      unitAmount: money(it.unitAmount),
    }));
}

const clean = (v: string | null | undefined) => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * Normalise the delivery line. Label and amount travel together: a label with no
 * amount would promise the customer a charge we can't put a number on, and an
 * amount with no label appears on their order as an unexplained sum. Either both
 * or neither — never half.
 */
function shippingFields(input: DraftInput, current?: { shippingLabel: string | null; shippingAmount: string | null }) {
  // A PATCH may name only one half. Fall back to what's stored for the other, so
  // repricing an existing delivery (amount only) doesn't delete the line, and
  // renaming it (label only) doesn't drop the charge.
  const label = "shippingLabel" in input ? clean(input.shippingLabel) : (current?.shippingLabel ?? null);
  const amount = "shippingAmount" in input ? money(input.shippingAmount) : (current?.shippingAmount ?? null);
  const both = label !== null && amount !== null;
  return {
    shippingLabel: both ? label : null,
    shippingAmount: both ? amount : null,
    shippingAddress: emptyAddress(input.shippingAddress) ? null : (input.shippingAddress ?? null),
  };
}

/** An address object whose every field is blank is no address at all. */
function emptyAddress(a: DraftAddress | null | undefined): boolean {
  if (!a) return true;
  return !Object.values(a).some((v) => typeof v === "string" && v.trim());
}

export async function createDraft(input: DraftInput, userId: number): Promise<number> {
  const db = await getDb();
  const [draft] = await db
    .insert(orderDrafts)
    .values({
      customerKey: clean(input.customerKey),
      companyName: clean(input.companyName),
      dealId: input.dealId ?? null,
      currency: clean(input.currency),
      couponCode: clean(input.couponCode),
      ...shippingFields(input),
      note: clean(input.note),
      customerNote: clean(input.customerNote),
      ownerId: input.ownerId ?? userId,
      createdBy: userId,
      status: "draft",
    })
    .returning({ id: orderDrafts.id });
  const rows = itemRows(draft.id, input.items);
  if (rows.length) await db.insert(orderDraftItems).values(rows);
  return draft.id;
}

/**
 * Patch an editable draft: update only the fields the caller actually sent, and
 * (when `items` is present) swap the whole line-item set.
 *
 * PATCH SEMANTICS ARE LOAD-BEARING. This is fed straight from a PATCH body whose
 * fields are all optional, so a full-replace would null every field the caller
 * omitted — and the shipped editor omits currency/companyName/dealId on every
 * save, silently changing a quote's currency and destroying its deal link.
 *
 * Refuses unless the draft is still an editable 'draft' (returns false, no write).
 * A 'sending' draft is mid-flight to the store and a 'sent' one has a real store
 * order behind it — editing either makes the CRM quote disagree with what the
 * customer will actually be charged.
 */
export async function updateDraft(id: number, input: DraftInput): Promise<boolean> {
  const db = await getDb();
  const has = (k: keyof DraftInput) => Object.prototype.hasOwnProperty.call(input, k);
  // Current delivery, so a PATCH naming only one half resolves against the other
  // instead of wiping it. Read only when the patch actually touches delivery.
  let shipping = shippingFields(input);
  if (has("shippingLabel") !== has("shippingAmount")) {
    const [cur] = await db
      .select({ shippingLabel: orderDrafts.shippingLabel, shippingAmount: orderDrafts.shippingAmount })
      .from(orderDrafts)
      .where(eq(orderDrafts.id, id))
      .limit(1);
    shipping = shippingFields(input, cur);
  }
  const rows = await db
    .update(orderDrafts)
    .set({
      ...(has("customerKey") ? { customerKey: clean(input.customerKey) } : {}),
      ...(has("companyName") ? { companyName: clean(input.companyName) } : {}),
      ...(has("dealId") ? { dealId: input.dealId ?? null } : {}),
      ...(has("currency") ? { currency: clean(input.currency) } : {}),
      ...(has("couponCode") ? { couponCode: clean(input.couponCode) } : {}),
      // Label and amount are one decision, so a PATCH naming EITHER resolves both
      // together against what's stored — clearing just the label must not leave an
      // orphan amount on the customer's bill, and changing just the amount must
      // not delete the line.
      ...(has("shippingLabel") || has("shippingAmount") ? shipping : {}),
      ...(has("shippingAddress") ? { shippingAddress: shipping.shippingAddress } : {}),
      ...(has("note") ? { note: clean(input.note) } : {}),
      ...(has("customerNote") ? { customerNote: clean(input.customerNote) } : {}),
      ...(input.ownerId != null ? { ownerId: input.ownerId } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(orderDrafts.id, id), eq(orderDrafts.status, "draft")))
    .returning({ id: orderDrafts.id });
  if (rows.length === 0) return false;

  if (input.items) {
    // Insert the new lines BEFORE deleting the old ones. There are no multi-query
    // transactions here (neon-http uses a connection per query), so a failed
    // insert — an out-of-range price, say — must not be able to leave the draft
    // with no lines at all. Worst case is visible duplicates, not a wiped quote.
    const previous = await db
      .select({ id: orderDraftItems.id })
      .from(orderDraftItems)
      .where(eq(orderDraftItems.draftId, id));
    const next = itemRows(id, input.items);
    if (next.length) await db.insert(orderDraftItems).values(next);
    if (previous.length) {
      await db.delete(orderDraftItems).where(
        inArray(
          orderDraftItems.id,
          previous.map((p) => p.id),
        ),
      );
    }
  }
  return true;
}

/** Advance the lifecycle (used by 2b when a pending order / pay-link is created). */
export async function setDraftStatus(
  id: number,
  status: DraftStatus,
  extra?: { wooOrderId?: number; payUrl?: string; sentAt?: Date },
): Promise<void> {
  const db = await getDb();
  await db
    .update(orderDrafts)
    .set({
      status,
      ...(extra?.wooOrderId != null ? { wooOrderId: extra.wooOrderId } : {}),
      ...(extra?.payUrl ? { payUrl: extra.payUrl } : {}),
      ...(extra?.sentAt ? { sentAt: extra.sentAt } : {}),
      updatedAt: new Date(),
    })
    .where(eq(orderDrafts.id, id));
}

/**
 * User-driven status change (the PATCH route). Deliberately CANNOT move a draft
 * out of the transient 'sending': that flag is the store write's idempotency
 * claim, and resetting it to 'draft' would let a second send win the claim and
 * create a second real order for one quote. Returns false when refused.
 */
export async function setUserDraftStatus(id: number, status: DraftStatus): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .update(orderDrafts)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(orderDrafts.id, id), ne(orderDrafts.status, "sending")))
    .returning({ id: orderDrafts.id });
  return rows.length > 0;
}

/**
 * Delete a draft and its lines. Refuses (returns false) while the draft is
 * 'sending': a store order is being created for it right now, and deleting the
 * row would orphan that real order — the pay-link and the record of what was
 * quoted would both be gone while the customer still has an order to pay.
 */
export async function deleteDraft(id: number): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .delete(orderDrafts)
    .where(and(eq(orderDrafts.id, id), ne(orderDrafts.status, "sending")))
    .returning({ id: orderDrafts.id });
  if (rows.length === 0) return false;
  await db.delete(orderDraftItems).where(eq(orderDraftItems.draftId, id));
  return true;
}

/**
 * How long a 'sending' claim may sit before another attempt may take it over.
 * The send itself is bounded far below this (the store call aborts at 15s), so
 * anything older is an attempt that died — a crashed instance, or a store error
 * ambiguous enough that we kept the claim deliberately.
 */
export const STALE_CLAIM_MS = 5 * 60_000;

/**
 * Atomically claim a draft for sending to the store: flip a FRESH 'draft' (no
 * linked order) to the transient 'sending' in a single UPDATE, returning true
 * only for the caller that won the row. This is the primary idempotency guard for
 * the store write — two concurrent / double-clicked sends can't both create an
 * order, and a cancelled/expired/paid/already-sent draft is never (re)sent.
 *
 * A claim STALE beyond `STALE_CLAIM_MS` is also re-claimable, so a draft stranded
 * by a dead attempt isn't a dead end whose only escape is deleting it (orphaning
 * a real store order) or rebuilding it under a new id (creating a second one).
 * Retrying is safe because the retry carries the SAME draft id: the plugin
 * returns — or resumes — the order already stamped with it rather than making
 * another.
 */
export async function claimDraftForSend(id: number): Promise<boolean> {
  const db = await getDb();
  const staleBefore = new Date(Date.now() - STALE_CLAIM_MS);
  const rows = await db
    .update(orderDrafts)
    .set({ status: "sending", updatedAt: new Date() })
    .where(
      and(
        eq(orderDrafts.id, id),
        isNull(orderDrafts.wooOrderId),
        or(
          eq(orderDrafts.status, "draft"),
          and(eq(orderDrafts.status, "sending"), lt(orderDrafts.updatedAt, staleBefore)),
        ),
      ),
    )
    .returning({ id: orderDrafts.id });
  return rows.length > 0;
}

/**
 * Release a claim back to 'draft' after a send that created NO order (a gating
 * error or an explicit store rejection), so the user can fix and retry. No-op
 * unless the draft is still the transient 'sending' with no linked order — so it
 * can never clobber a draft that meanwhile got linked.
 */
export async function releaseDraftClaim(id: number): Promise<void> {
  const db = await getDb();
  await db
    .update(orderDrafts)
    .set({ status: "draft", updatedAt: new Date() })
    .where(and(eq(orderDrafts.id, id), eq(orderDrafts.status, "sending"), isNull(orderDrafts.wooOrderId)));
}

/** Link the created store order to the draft (status → 'sent'). Idempotent by id. */
export async function linkDraftOrder(id: number, order: { wooOrderId: number; payUrl?: string | null }): Promise<void> {
  const db = await getDb();
  await db
    .update(orderDrafts)
    .set({ status: "sent", wooOrderId: order.wooOrderId, payUrl: order.payUrl ?? null, sentAt: new Date(), updatedAt: new Date() })
    .where(eq(orderDrafts.id, id));
}

function toItemView(r: typeof orderDraftItems.$inferSelect): DraftItemView {
  const unit = r.unitAmount != null ? Number(r.unitAmount) : 0;
  return {
    id: r.id,
    productId: r.productId,
    variationId: r.variationId,
    name: r.name,
    sku: r.sku,
    quantity: r.quantity,
    unitAmount: r.unitAmount,
    lineTotal: (Number.isFinite(unit) ? unit : 0) * (r.quantity || 0),
  };
}

export async function getDraftView(id: number): Promise<DraftView | null> {
  const db = await getDb();
  const [d] = await db.select().from(orderDrafts).where(eq(orderDrafts.id, id)).limit(1);
  if (!d) return null;
  const items = await db.select().from(orderDraftItems).where(eq(orderDraftItems.draftId, id));
  let customerName: string | null = null;
  if (d.customerKey) {
    const [c] = await db
      .select({ name: customerContact.name })
      .from(customerContact)
      .where(eq(customerContact.customerKey, d.customerKey))
      .limit(1);
    customerName = c?.name ?? null;
  }
  const itemViews = items.map(toItemView);
  const lines = items.map((i) => ({ quantity: i.quantity, unitAmount: i.unitAmount }));
  return {
    ...d,
    status: d.status as DraftStatus,
    shippingAddress: (d.shippingAddress as DraftAddress | null) ?? null,
    customerName,
    items: itemViews,
    itemCount: itemViews.length,
    goodsTotal: draftTotal(lines),
    total: draftGrandTotal(lines, d.shippingAmount),
  };
}

export interface DraftListRow {
  id: number;
  status: DraftStatus;
  customerKey: string | null;
  customerName: string | null;
  currency: string | null;
  itemCount: number;
  total: number;
  wooOrderId: number | null;
  /** What the STORE says about the linked order right now. The draft's own
   * status can lag (a push can be missed), and an operator scanning the board
   * needs to see "paid" without opening each one. */
  storeStatus: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
}

/** Board list — drafts with item counts, totals, and a customer display name. */
export async function listDraftViews(opts?: { status?: DraftStatus }): Promise<DraftListRow[]> {
  const db = await getDb();
  const base = db.select().from(orderDrafts).orderBy(desc(orderDrafts.updatedAt)).limit(500);
  const drafts = opts?.status
    ? await db.select().from(orderDrafts).where(eq(orderDrafts.status, opts.status)).orderBy(desc(orderDrafts.updatedAt)).limit(500)
    : await base;
  if (!drafts.length) return [];

  const ids = drafts.map((d) => d.id);
  const items = await db.select().from(orderDraftItems).where(inArray(orderDraftItems.draftId, ids));
  const byDraft = new Map<number, typeof items>();
  for (const it of items) {
    const list = byDraft.get(it.draftId) ?? [];
    list.push(it);
    byDraft.set(it.draftId, list);
  }
  // Live store status for the linked orders, in one query.
  const orderIds = [...new Set(drafts.map((d) => d.wooOrderId).filter((v): v is number => v != null))];
  const storeStatuses = new Map<number, string>();
  if (orderIds.length) {
    const { wooOrders } = await import("@/db/schema");
    const rows = await db
      .select({ id: wooOrders.id, status: wooOrders.status })
      .from(wooOrders)
      .where(inArray(wooOrders.id, orderIds));
    for (const r of rows) if (r.status) storeStatuses.set(r.id, r.status);
  }

  const keys = [...new Set(drafts.map((d) => d.customerKey).filter((k): k is string => !!k))];
  const names = new Map<string, string>();
  if (keys.length) {
    const contacts = await db
      .select({ key: customerContact.customerKey, name: customerContact.name })
      .from(customerContact)
      .where(inArray(customerContact.customerKey, keys));
    for (const c of contacts) if (c.name) names.set(c.key, c.name);
  }

  return drafts.map((d) => {
    const its = byDraft.get(d.id) ?? [];
    return {
      id: d.id,
      status: d.status as DraftStatus,
      customerKey: d.customerKey,
      customerName: d.customerKey ? names.get(d.customerKey) ?? null : null,
      currency: d.currency,
      itemCount: its.length,
      // Goods + delivery, matching the quote and the pay-link.
      total: draftGrandTotal(
        its.map((i) => ({ quantity: i.quantity, unitAmount: i.unitAmount })),
        d.shippingAmount,
      ),
      wooOrderId: d.wooOrderId,
      storeStatus: d.wooOrderId != null ? storeStatuses.get(d.wooOrderId) ?? null : null,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
    };
  });
}

/**
 * Which of these store orders started life as a CRM draft.
 *
 * There is no `created_via` value for it — an order our own plugin creates
 * arrives tagged `rest-api` like any other integration, so provenance can only
 * be read back through the link the draft itself holds. `order_drafts.wooOrderId`
 * has a partial unique index over its non-null rows, so this is one index scan
 * over the ids on the page, not a table scan.
 */
export async function draftOriginForOrders(orderIds: number[]): Promise<Set<number>> {
  const ids = [...new Set(orderIds.filter((id) => Number.isInteger(id)))];
  if (!ids.length) return new Set();
  const db = await getDb();
  const rows = await db
    .select({ wooOrderId: orderDrafts.wooOrderId })
    .from(orderDrafts)
    .where(inArray(orderDrafts.wooOrderId, ids));
  return new Set(rows.map((r) => r.wooOrderId).filter((v): v is number => v != null));
}

export interface OpenDraftRef {
  id: number;
  status: DraftStatus;
}

/**
 * The one quote this customer currently has in flight, for a rail that has room
 * for a single row rather than a board.
 *
 * Only `draft` and `sent` count as in flight. `paid`, `cancelled` and `expired`
 * are settled — surfacing a paid quote beside a live conversation invites a rep
 * to re-send something the customer already bought — and `sending` is the
 * transient send-claim, which is a state the UI should never catch mid-flight.
 *
 * Newest by `updatedAt`, matching how the drafts board itself orders.
 */
export async function latestOpenDraftForCustomer(customerKey: string): Promise<OpenDraftRef | null> {
  const key = customerKey.trim();
  if (!key) return null;
  const db = await getDb();
  const [row] = await db
    .select({ id: orderDrafts.id, status: orderDrafts.status })
    .from(orderDrafts)
    .where(and(eq(orderDrafts.customerKey, key), inArray(orderDrafts.status, ["draft", "sent"])))
    .orderBy(desc(orderDrafts.updatedAt))
    .limit(1);
  return row ? { id: row.id, status: row.status as DraftStatus } : null;
}

/* ------------------------- store-order reconciliation ------------------------ */

/** Store statuses that mean the customer paid. Mirrors the analytics config's
 * paidStatuses — kept literal here so this module doesn't pull analytics in. */
const PAID_STORE_STATUSES = ["completed", "processing"];
/** Store statuses that mean this order will never be paid. */
const DEAD_STORE_STATUSES = ["cancelled", "failed", "refunded", "deleted_remote"];

export interface DraftReconcileResult {
  draftId: number;
  from: DraftStatus;
  to: DraftStatus;
  ownerId: number;
  customerKey: string | null;
  /** What the store charged when `totalIsAuthoritative`; our estimate otherwise. */
  total: number;
  /**
   * False means `total` is the CRM's pre-VAT, pre-coupon estimate and must not
   * be stated as fact — say "is paid", not "paid £X".
   */
  totalIsAuthoritative: boolean;
  currency: string | null;
}

/**
 * Advance a draft to match what the store now says about the order it became.
 *
 * Until this existed the loop never closed: a draft sat at 'sent' forever, so
 * nobody learned that a customer had paid (or that the store had cancelled the
 * unpaid order and killed the pay-link), and the "in progress" board filled with
 * orders that were long since settled.
 *
 * Deliberately ONE-WAY and 'sent'-only:
 *  - it must never touch a draft mid-send ('sending' is the create-order claim),
 *  - it must never fight a human who set the status by hand,
 *  - and the UPDATE ... WHERE status='sent' RETURNING makes the transition the
 *    thing that decides whether to notify. Two concurrent callers (a push and
 *    the sync's batch pass) can both run this; only the one that actually moved
 *    the row gets a row back, so the customer's payment is announced exactly
 *    once without a separate "notified" flag.
 */
export async function reconcileDraftOrder(
  wooOrderId: number,
  storeStatus: string,
): Promise<DraftReconcileResult | null> {
  const status = (storeStatus ?? "").trim().toLowerCase().replace(/^wc-/, "");
  const to: DraftStatus | null = PAID_STORE_STATUSES.includes(status)
    ? "paid"
    : DEAD_STORE_STATUSES.includes(status)
      ? "cancelled"
      : null;
  if (!to) return null; // still pending/on-hold — nothing settled yet

  const db = await getDb();
  const rows = await db
    .update(orderDrafts)
    .set({ status: to, updatedAt: new Date() })
    .where(and(eq(orderDrafts.wooOrderId, wooOrderId), eq(orderDrafts.status, "sent")))
    .returning({
      id: orderDrafts.id,
      ownerId: orderDrafts.ownerId,
      createdBy: orderDrafts.createdBy,
      customerKey: orderDrafts.customerKey,
      currency: orderDrafts.currency,
    });
  const row = rows[0];
  if (!row) return null;

  // What the customer ACTUALLY paid, from the store — not our estimate of it.
  //
  // getDraftView().total is Σ qty × unitAmount + shipping, seeded from
  // woo_products.price: no VAT, no coupon, no delivery tax. This module's own
  // neighbours say so in as many words — create-order.ts ("the store is the
  // pricing authority", we send only ids and quantities) and price-order.ts
  // ("the CRM can only estimate a total … wrong in both directions"), and the
  // draft editor hedges the same number on screen as an "Estimated total".
  // Announcing it as "acme@clinic.com paid £1,015.00" dropped the hedge and
  // made a past-tense claim about someone's money: on a VAT-exclusive store
  // every paid notification was understated by the whole VAT amount, and the
  // draft page beside it showed the real figure from woo_orders.total.
  //
  // The authoritative number is available by the time we get here — the ingest
  // route only calls this after upsertOrderById has landed the order — but fall
  // back to the estimate if the mirror hasn't caught up, since a slightly wrong
  // amount beats no notification at all.
  const { wooOrders } = await import("@/db/schema");
  const [storeOrder] = await db
    .select({ total: wooOrders.total, currency: wooOrders.currency })
    .from(wooOrders)
    .where(eq(wooOrders.id, wooOrderId));
  const storeTotal = storeOrder?.total == null ? null : Number(storeOrder.total);
  const view = storeTotal == null ? await getDraftView(row.id) : null;

  return {
    draftId: row.id,
    from: "sent",
    to,
    ownerId: row.ownerId ?? row.createdBy,
    customerKey: row.customerKey,
    total: storeTotal ?? view?.total ?? 0,
    /** True when `total` is what the store charged; false when it's our estimate. */
    totalIsAuthoritative: storeTotal != null,
    currency: storeOrder?.currency ?? row.currency,
  };
}

/**
 * Safety net for reconcileDraftOrder: settle every 'sent' draft whose store
 * order has since moved on. A push can be missed (the plugin fires and forgets),
 * so without this pass a paid order could leave its draft stranded indefinitely.
 * Runs at the end of a sync, when the mirror is fresh.
 */
export async function reconcileSentDrafts(limit = 200): Promise<DraftReconcileResult[]> {
  const db = await getDb();
  const pending = await db
    .select({ id: orderDrafts.id, wooOrderId: orderDrafts.wooOrderId })
    .from(orderDrafts)
    .where(and(eq(orderDrafts.status, "sent"), isNotNull(orderDrafts.wooOrderId)))
    .limit(limit);
  if (!pending.length) return [];

  const ids = pending.map((p) => p.wooOrderId).filter((v): v is number => v != null);
  if (!ids.length) return [];
  const { wooOrders } = await import("@/db/schema");
  const orders = await db
    .select({ id: wooOrders.id, status: wooOrders.status })
    .from(wooOrders)
    .where(inArray(wooOrders.id, ids));

  const out: DraftReconcileResult[] = [];
  for (const o of orders) {
    const r = await reconcileDraftOrder(o.id, o.status ?? "");
    if (r) out.push(r);
  }
  return out;
}
