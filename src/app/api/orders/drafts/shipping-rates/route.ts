import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { listStoreShippingRates } from "@/lib/woo/shipping-rates";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";

/**
 * The store's own configured shipping rates, for the delivery picker in the quote
 * editor. Read-only (GET to the Woo REST API) — the store stays the authority on
 * what delivery costs; the CRM only relays the operator's choice onto the order.
 * Returns an empty list rather than an error when the store is unreachable, so
 * the editor falls back to a typed amount instead of blocking the quote.
 */
export async function GET() {
  const off = await guardPlugin("store");
  if (off) return off;
  try {
    await requireRole(...ROLE_SETS.commerceSalesUp);
    return NextResponse.json({ rates: await listStoreShippingRates() });
  } catch (err) {
    return handleApiError(err, { tag: "[order-drafts] shipping rates failed:" });
  }
}
