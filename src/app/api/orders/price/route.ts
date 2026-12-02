import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS, canSeeCommerce } from "@/lib/roles";
import { getRoleAccess, isStoreShippingQuotesEnabled } from "@/lib/settings";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { priceOrderWithStore } from "@/lib/wp/actions/price-order";
import { WpActionUnavailable } from "@/lib/wp/actions/channel";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        variationId: z.number().int().positive().nullish(),
        quantity: z.number().int().positive().max(9999),
      }),
    )
    .max(200),
  coupon: z.string().max(100).nullish(),
  customerEmail: z.string().max(320).nullish(),
  shippingAmount: z.number().min(0).max(1_000_000).nullish(),
  shippingAddress: z.record(z.string(), z.string().max(200).nullish()).nullish(),
  /** Ask the store to rate delivery for this address and return the real
   * options, instead of the operator picking from the configured list. */
  rateShipping: z.boolean().optional(),
});

/**
 * "What would the store actually charge for these lines?" — priced by the store
 * itself, so it isn't an estimate.
 *
 * Takes the lines from the request rather than a saved draft on purpose: the
 * operator is editing when they ask, and pricing the saved row instead would
 * quote a version that isn't on their screen. It's safe to accept them because
 * only product ids and quantities travel — never a price. The store looks
 * everything up itself, so the worst a tampered payload can do is ask what some
 * other product costs.
 *
 * Creates nothing, so there is no mutation to audit; graceful-off, so a store
 * that can't be reached leaves the CRM's own estimate in place.
 */
export async function POST(req: Request) {
  const off = await guardPlugin("store");
  if (off) return off;
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    if (!canSeeCommerce(user.role, await getRoleAccess())) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const parsed = await parseBody(req, bodySchema);
    if (!parsed.ok) return parsed.response;

    // Strip blank address fields — an address of empty strings would set the tax
    // location to nowhere, which is worse than letting the store's base apply.
    const addr = parsed.data.shippingAddress ?? null;
    const shippingAddress = addr
      ? Object.fromEntries(Object.entries(addr).filter(([, v]) => typeof v === "string" && v.trim() !== ""))
      : null;

    // Asking the store to rate DELIVERY is switchable in Settings → Delivery.
    // Enforced here and not only by hiding the button, because a switch the
    // server ignores is not a switch — anyone with the endpoint could still
    // reach the store, and an admin who turned it off would have been told
    // something untrue. Pricing the GOODS is unaffected: the toggle is about
    // delivery, and killing the price check with it would be a second, silent
    // change nobody asked for.
    const wantsRates = Boolean(parsed.data.rateShipping && shippingAddress && Object.keys(shippingAddress).length);
    if (wantsRates && !(await isStoreShippingQuotesEnabled())) {
      return NextResponse.json(
        {
          error: "Asking your store for delivery prices is switched off in Settings → Delivery.",
          reason: "shipping_quotes_disabled",
        },
        { status: 409 },
      );
    }

    const price = await priceOrderWithStore({
      items: parsed.data.items,
      coupon: parsed.data.coupon ?? null,
      customerEmail: parsed.data.customerEmail?.trim() || null,
      shippingAmount: parsed.data.shippingAmount ?? null,
      shippingAddress: shippingAddress && Object.keys(shippingAddress).length ? shippingAddress : null,
      // Only ever rate against a real address — rating with none makes
      // WooCommerce fall back to the store's base country, which would offer
      // options that do not apply to the customer at all.
      rateShipping: wantsRates,
      userId: user.id,
    });
    return NextResponse.json({ ok: true, price });
  } catch (err) {
    if (err instanceof WpActionUnavailable) {
      return NextResponse.json({ error: err.message, reason: err.reason }, { status: 409 });
    }
    return handleApiError(err, { tag: "[orders] store pricing failed:" });
  }
}
