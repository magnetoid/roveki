import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { wooOrders, wooOrderItems } from "@/db/schema";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { createDraft } from "@/lib/crm/order-drafts";
import { customerOrderDefaults } from "@/lib/crm/order-address";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";

/** Seed a new draft from a past order (the "reorder" launcher on the order page).
 * Reads the synced order + its line items — no store call (read-only). */
export async function POST(req: Request) {
  const off = await guardPlugin("store");
  if (off) return off;
  try {
    const user = await requireRole(...ROLE_SETS.commerceSalesUp);
    const parsed = await parseBody(req, z.object({ orderId: z.number().int().positive() }));
    if (!parsed.ok) return parsed.response;

    const db = await getDb();
    const [order] = await db
      .select({ email: wooOrders.emailNormalized, currency: wooOrders.currency })
      .from(wooOrders)
      .where(eq(wooOrders.id, parsed.data.orderId))
      .limit(1);
    if (!order) return NextResponse.json({ error: "order not found" }, { status: 404 });

    const items = await db.select().from(wooOrderItems).where(eq(wooOrderItems.orderId, parsed.data.orderId));
    // Carry the customer's address across. Without it the reordered draft is
    // quoted against the STORE's base address, so its tax can differ from the
    // order it was copied from — the one place a reorder must not surprise
    // anyone. Resolved from history rather than this order alone, because an
    // older order may be the one that actually carries a full address.
    const defaults = order.email ? await customerOrderDefaults(order.email) : null;

    const id = await createDraft(
      {
        customerKey: order.email,
        currency: order.currency,
        companyName: defaults?.companyName ?? null,
        shippingAddress: defaults?.address ?? null,
        items: items.map((it) => {
          const qty = it.quantity || 1;
          // Price from `subtotal` (BEFORE any discount), not `total` (after it).
          // The coupon isn't carried into the new draft, so seeding from the
          // discounted total would quote the customer a price the store will
          // never charge — a £200 order re-quoted at £100 behind a £200 pay-link.
          const gross = it.subtotal != null ? Number(it.subtotal) : it.total != null ? Number(it.total) : 0;
          return {
            productId: it.productId ?? null,
            variationId: it.variationId ?? null,
            name: it.name,
            sku: it.sku,
            quantity: qty,
            unitAmount: qty > 0 ? gross / qty : gross, // per-unit, pre-discount
          };
        }),
      },
      user.id,
    );
    await audit({ userId: user.id, action: "order_draft.create", entity: "order_draft", entityId: String(id), detail: { source: "reorder", fromOrder: parsed.data.orderId } });
    return NextResponse.json({ id });
  } catch (err) {
    return handleApiError(err, { tag: "[order-drafts] reorder failed:" });
  }
}
