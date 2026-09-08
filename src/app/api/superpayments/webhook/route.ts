import { NextResponse } from "next/server";
import { getSuperConfig } from "@/lib/settings";
import { verifySuperSignature } from "@/lib/superpayments/client";
import { isPluginEnabled } from "@/lib/plugins";
import { markPaymentLink } from "@/lib/billing/payment-links";
import type { PaymentLink } from "@/db/schema";

export const dynamic = "force-dynamic";

/**
 * Super Payments webhook receiver. Public (Super has no session) but gated by
 * the signing secret (Confirmation ID). Marks the mirrored payment link paid /
 * failed / cancelled. Acknowledges 200 when the plugin is off so Super stops
 * retrying without us mutating anything.
 */
function statusFor(eventType: string, dataStatus?: string): PaymentLink["status"] | null {
  const t = eventType.toLowerCase();
  if (t === "payment.success") return "paid";
  if (t === "payment.failed") {
    const s = (dataStatus ?? "").toLowerCase();
    if (s.includes("cancel")) return "cancelled";
    return "failed";
  }
  return null; // refunds / payment-method events — ignore for link status
}

export async function POST(req: Request) {
  const cfg = await getSuperConfig();
  if (!cfg.webhookSecret) {
    return NextResponse.json({ error: "Webhook secret not configured." }, { status: 503 });
  }
  const payload = await req.text();
  const sig = req.headers.get("super-signature");
  if (!verifySuperSignature(payload, sig, cfg.webhookSecret)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }
  if (!(await isPluginEnabled("superpayments"))) {
    return NextResponse.json({ received: true, skipped: "superpayments plugin disabled" });
  }

  let event: {
    eventType?: string;
    data?: {
      status?: string;
      paymentId?: string;
      paymentLinkId?: string;
      linkId?: string;
      id?: string;
      externalReference?: string;
    };
  };
  try {
    event = JSON.parse(payload);
  } catch {
    return NextResponse.json({ error: "Bad payload." }, { status: 400 });
  }

  const d = event.data ?? {};
  const status = statusFor(event.eventType ?? "", d.status);
  if (status) {
    try {
      await markPaymentLink({
        providerLinkId: d.paymentLinkId ?? d.linkId ?? d.id ?? null,
        externalReference: d.externalReference ?? null,
        providerPaymentId: d.paymentId ?? null,
        status,
      });
    } catch (e) {
      // Transient failure (DB blip): 500 so Super RETRIES. Poison shapes never
      // reach this throw — markPaymentLink no-ops on unknown links and never
      // regresses a paid status, so replays are always safe. Answering 200
      // here (the old behaviour) meant one DB blip left the link (and its
      // deal) permanently unpaid.
      console.error("[superpayments/webhook] update failed (will 500 for retry):", e);
      return NextResponse.json({ error: "transient failure — retry" }, { status: 500 });
    }
  }
  return NextResponse.json({ received: true });
}
