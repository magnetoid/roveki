import { NextResponse } from "next/server";
import {
  getStripeWebhookSecret,
  verifyStripeSignature,
  type StripeInvoice,
} from "@/lib/stripe/client";
import { updateInvoiceFromStripe } from "@/lib/billing/invoices";
import { isPluginEnabled } from "@/lib/plugins";

export const dynamic = "force-dynamic";

/**
 * Stripe webhook receiver. Public (Stripe has no session) but gated by the
 * signing secret: without STRIPE_WEBHOOK_SECRET we reject rather than trust
 * unverified events. Keeps mirrored invoices in sync (paid / finalized / void).
 */
export async function POST(req: Request) {
  const secret = await getStripeWebhookSecret();
  if (!secret) {
    return NextResponse.json({ error: "Webhook secret not configured." }, { status: 503 });
  }
  const payload = await req.text();
  const sig = req.headers.get("stripe-signature");
  if (!verifyStripeSignature(payload, sig, secret)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }
  // Plugin off → acknowledge (200) so Stripe doesn't retry, but change nothing.
  if (!(await isPluginEnabled("stripe"))) {
    return NextResponse.json({ received: true, skipped: "stripe plugin disabled" });
  }

  let event: { type?: string; data?: { object?: StripeInvoice } };
  try {
    event = JSON.parse(payload);
  } catch {
    return NextResponse.json({ error: "Bad payload." }, { status: 400 });
  }

  const type = event.type ?? "";
  const obj = event.data?.object;
  if (obj?.id && type.startsWith("invoice.")) {
    try {
      await updateInvoiceFromStripe(obj);
    } catch (e) {
      // Transient failure (DB blip): 500 so Stripe RETRIES (it backs off for up
      // to ~3 days). Poison shapes never reach this throw — the update is a
      // no-op for unknown invoices and status-monotonic on replays, so a retry
      // of the same event is always safe. Answering 200 here (the old
      // behaviour) meant one DB blip lost the paid/void transition forever.
      console.error("[stripe/webhook] update failed (will 500 for retry):", e);
      return NextResponse.json({ error: "transient failure — retry" }, { status: 500 });
    }
  }
  return NextResponse.json({ received: true });
}
