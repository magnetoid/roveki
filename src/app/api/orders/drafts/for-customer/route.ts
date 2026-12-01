import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { createDraft } from "@/lib/crm/order-drafts";
import { customerOrderDefaults } from "@/lib/crm/order-address";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";

/**
 * Start an empty order for a known customer — the "New order" button on their
 * 360, so a rep on the phone doesn't have to go to /orders and search for the
 * person already on screen.
 *
 * The address is resolved SERVER-side from their order history rather than
 * posted by the page. Not for safety (the draft editor may set any address the
 * operator types), but so the same answer is produced wherever an order starts,
 * and so a page that happens not to have loaded orders can still pre-fill.
 *
 * Read-only with respect to the store: it reads the synced mirror and writes
 * only a CRM draft. Nothing reaches WooCommerce until the operator explicitly
 * creates the order.
 */
export async function POST(req: Request) {
  const off = await guardPlugin("store");
  if (off) return off;
  try {
    const user = await requireRole(...ROLE_SETS.commerceSalesUp);
    const parsed = await parseBody(req, z.object({ customerKey: z.string().min(1).max(320) }));
    if (!parsed.ok) return parsed.response;

    const customerKey = parsed.data.customerKey.trim().toLowerCase();
    const defaults = await customerOrderDefaults(customerKey);

    const id = await createDraft(
      {
        customerKey,
        companyName: defaults.companyName,
        currency: defaults.currency,
        shippingAddress: defaults.address,
      },
      user.id,
    );
    await audit({
      userId: user.id,
      action: "order_draft.create",
      entity: "order_draft",
      entityId: String(id),
      detail: { source: "contact", customerKey, prefilledAddress: !!defaults.address },
    });
    return NextResponse.json({ id });
  } catch (err) {
    return handleApiError(err, { tag: "[order-drafts] create for customer failed:" });
  }
}
