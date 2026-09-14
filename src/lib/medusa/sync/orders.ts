/**
 * Orders and their line items — the spine. Everything downstream (revenue,
 * cohorts, segments, the worklist, reorder prediction) reads what this writes,
 * which is the same `woo_orders` / `woo_order_items` mirror WooCommerce fills.
 *
 * Medusa splits an order's state across `status`, `payment_status` and
 * `fulfillment_status`; `orderStatus()` folds those into the one status string
 * the mirror holds. Both are kept in `raw` so nothing is thrown away.
 */
import { getDb } from "@/db";
import { wooOrderItems, wooOrders } from "@/db/schema";
import { setAllExcept } from "@/lib/woo/sync";
import { contactFromBilling, upsertContacts, type ContactInput } from "@/lib/woo/contacts";
import { medusaGet, type MedusaGetBudget, type MedusaOrderRaw } from "../client";
import { localIdsFor } from "./ids";
import {
  address,
  amount,
  at,
  bumpState,
  getCheckpoint,
  maxDate,
  norm,
  orderStatus,
  paginate,
  type EntityStat,
} from "./shared";
import type { Deadline } from "@/lib/runtime/deadline";

/** The Admin API returns a thin order by default; the mirror needs the items,
 * the addresses and the money, so every read asks for them explicitly. */
export const ORDER_FIELDS =
  "*items,*shipping_address,*billing_address,*shipping_methods,*payment_collections,*promotions";

export async function processOrderBatch(rows: MedusaOrderRaw[]): Promise<number> {
  if (rows.length === 0) return 0;
  const db = await getDb();

  const orderIds = await localIdsFor("order", rows.map((o) => o.id), db);
  const customerIds = await localIdsFor(
    "customer",
    rows.map((o) => o.customer_id).filter((id): id is string => Boolean(id)),
    db,
  );
  const itemIds = await localIdsFor("order_item", rows.flatMap((o) => (o.items ?? []).map((i) => i.id)), db);
  const productIds = await localIdsFor(
    "product",
    rows.flatMap((o) => (o.items ?? []).map((i) => i.product_id).filter((id): id is string => Boolean(id))),
    db,
  );

  const values = rows
    .map((o) => {
      const id = orderIds.get(o.id);
      if (id == null) return null;
      const billing = o.billing_address ?? null;
      const email = o.email ?? null;
      const payment = o.payment_collections?.flatMap((p) => p.payments ?? []) ?? [];
      const captured = payment.map((p) => at(p.captured_at)).reduce<Date | null>(maxDate, null);
      return {
        id,
        number: o.display_id != null ? String(o.display_id) : null,
        status: orderStatus(o),
        currency: o.currency_code?.toUpperCase() ?? null,
        total: amount(o.total),
        totalTax: amount(o.tax_total),
        discountTotal: amount(o.discount_total),
        customerId: o.customer_id ? (customerIds.get(o.customer_id) ?? null) : null,
        email,
        emailNormalized: norm(email),
        firstName: billing?.first_name ?? o.shipping_address?.first_name ?? null,
        lastName: billing?.last_name ?? o.shipping_address?.last_name ?? null,
        dateCreated: at(o.created_at),
        datePaid: captured,
        // Medusa has no single "completed" stamp; the mirror's dateCompleted is
        // what "fulfilled" means here, and only once it actually is.
        dateCompleted:
          o.fulfillment_status === "fulfilled" || o.fulfillment_status === "delivered" ? at(o.updated_at) : null,
        dateModified: at(o.updated_at),
        itemsCount: (o.items ?? []).reduce((n, i) => n + (i.quantity ?? 0), 0),
        shippingTotal: amount(o.shipping_total),
        shippingMethod: o.shipping_methods?.[0]?.name ?? null,
        paymentMethod: payment[0]?.provider_id ?? null,
        couponCodes: (o.promotions ?? []).map((p) => p.code).filter(Boolean),
        refundedTotal: amount(o.refunded_total),
        refundedAt: o.refunded_total ? at(o.updated_at) : null,
        createdVia: "medusa",
        shipping: address(o.shipping_address),
        raw: o as unknown,
        syncedAt: new Date(),
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);
  if (values.length === 0) return 0;

  await db
    .insert(wooOrders)
    .values(values)
    .onConflictDoUpdate({ target: wooOrders.id, set: setAllExcept(wooOrders, ["id"]) });

  const items = rows.flatMap((o) => {
    const orderId = orderIds.get(o.id);
    if (orderId == null) return [];
    return (o.items ?? []).flatMap((i) => {
      const id = itemIds.get(i.id);
      if (id == null) return [];
      return [
        {
          id,
          orderId,
          productId: i.product_id ? (productIds.get(i.product_id) ?? null) : null,
          variationId: null,
          name: i.title ?? null,
          sku: i.variant_sku ?? null,
          quantity: i.quantity ?? null,
          subtotal: amount(i.subtotal),
          total: amount(i.total),
        },
      ];
    });
  });
  if (items.length) {
    await db
      .insert(wooOrderItems)
      .values(items)
      .onConflictDoUpdate({ target: wooOrderItems.id, set: setAllExcept(wooOrderItems, ["id"]) });
  }

  // Contact details ride in on the order the same way they do from Woo billing,
  // so the CRM has a phone and an address without a second pass.
  const contacts = rows
    .map((o): ContactInput | null => {
      const b = o.billing_address ?? o.shipping_address;
      if (!b || !o.email) return null;
      return contactFromBilling(
        {
          email: o.email,
          first_name: b.first_name ?? undefined,
          last_name: b.last_name ?? undefined,
          phone: b.phone ?? undefined,
          company: b.company ?? undefined,
          address_1: b.address_1 ?? undefined,
          address_2: b.address_2 ?? undefined,
          city: b.city ?? undefined,
          state: b.province ?? undefined,
          postcode: b.postal_code ?? undefined,
          country: b.country_code?.toUpperCase() ?? undefined,
        },
        at(o.created_at),
      );
    })
    .filter((c): c is ContactInput => c !== null);
  if (contacts.length) await upsertContacts(contacts);

  return values.length;
}

/** One order by Medusa id — the single-record path the ingest webhook uses. */
export async function upsertOrderById(externalId: string): Promise<boolean> {
  const res = await medusaGet<MedusaOrderRaw>("orders", "orders", {
    id: externalId,
    limit: 1,
    fields: ORDER_FIELDS,
  });
  const row = res.data.find((o) => o.id === externalId);
  if (!row) return false;
  await processOrderBatch([row]);
  return true;
}

export async function syncOrders(
  incremental: boolean,
  clock: Deadline,
  budget: MedusaGetBudget = {},
): Promise<EntityStat> {
  const db = await getDb();
  const stat: EntityStat = { fetched: 0, upserted: 0, pages: 0 };
  const since = incremental ? await getCheckpoint(db, "orders") : undefined;
  let high: Date | null = null;

  const params: Record<string, string | number | undefined> = {
    fields: ORDER_FIELDS,
    ...(since ? { order: "updated_at", updated_at: JSON.stringify({ $gte: since.toISOString() }) } : {}),
  };

  for await (const page of paginate<MedusaOrderRaw>("orders", "orders", params, budget)) {
    stat.pages += 1;
    stat.fetched += page.length;
    stat.upserted += await processOrderBatch(page);
    for (const o of page) high = maxDate(high, at(o.updated_at));
    // Checkpoint every page on the incremental pass, so a run killed halfway
    // resumes where it stopped instead of restarting the window.
    if (incremental && high) await bumpState(db, "orders", high, 0);
    // Out of clock: stop on a page boundary. Orders is the pass most likely to
    // hit this — a first full import is the whole history — and the per-page
    // checkpoint above is what makes stopping safe rather than lossy.
    if (clock.expired()) break;
  }

  await bumpState(db, "orders", high, stat.upserted);
  return stat;
}
