import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { aiRateLimit } from "@/lib/net/ai-rate";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { adviseShipping, ShippingAdviceUnavailable } from "@/lib/orders/shipping-advice";
import { appCurrency } from "@/lib/format";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Suggest a delivery charge for the draft being edited, from the shop's written
 * delivery policy (Settings → Delivery).
 *
 * ADVISORY. It returns a number and the reasoning behind it; applying it is a
 * click in the editor, because the draft's shipping amount is relayed verbatim
 * as the customer's delivery charge. It never touches the draft itself, so this
 * is a pure read — a POST only because the order lines go in the body.
 *
 * Same role gate as the rest of the quote editor, and rate-limited like every
 * other AI surface: it is one model call per press.
 */
const schema = z
  .object({
    currency: z.string().max(8).optional(),
    destination: z.string().max(400).nullable().optional(),
    // Both only matter to which side of a threshold this order falls on, so both
    // are optional and absence means "unknown", never a default. The tax basis
    // is known only once the operator has priced against the store.
    pricesIncludeTax: z.boolean().nullable().optional(),
    couponCode: z.string().max(120).nullable().optional(),
    lines: z
      .array(
        z.object({
          name: z.string().max(300),
          quantity: z.number(),
          unitAmount: z.number(),
        }),
      )
      // Bounded so one press can't turn a 500-line draft into an enormous prompt.
      .max(200),
  })
  .passthrough();

export async function POST(req: Request) {
  const off = await guardPlugin("store");
  if (off) return off;
  try {
    const user = await requireRole(...ROLE_SETS.commerceSalesUp);
    const limited = await aiRateLimit(user.id, "shipping-advice", 60);
    if (limited) return limited;

    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    const advice = await adviseShipping({
      // Non-finite values would reach the prompt as "NaN" and come back as a
      // confidently wrong figure, so they are dropped here rather than trusted.
      lines: b.lines
        .filter((l) => Number.isFinite(l.quantity) && Number.isFinite(l.unitAmount))
        .map((l) => ({ name: l.name, quantity: l.quantity, unitAmount: l.unitAmount })),
      currency: (b.currency || appCurrency()).toUpperCase(),
      destination: b.destination ?? null,
      pricesIncludeTax: b.pricesIncludeTax ?? null,
      couponCode: b.couponCode ?? null,
    });
    return NextResponse.json({ advice });
  } catch (err) {
    // "Not set up yet" is not a failure — the editor hides the button on it.
    if (err instanceof ShippingAdviceUnavailable) {
      return NextResponse.json({ error: err.message, unavailable: true }, { status: 409 });
    }
    return handleApiError(err, { tag: "[order-drafts] shipping advice failed:" });
  }
}
