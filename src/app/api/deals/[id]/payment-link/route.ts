import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { getDealById } from "@/lib/crm/deals";
import { createPaymentLink, listPaymentLinksForDeal } from "@/lib/billing/payment-links";
import { audit } from "@/lib/audit";
import { mayActOnDeal, loadDealOwnership } from "@/lib/crm/deal-access";

export const dynamic = "force-dynamic";

const createLinkSchema = z
  .object({
    amount: z.unknown().optional(), // major units (e.g. pounds); route coerces via Number(b.amount)
    email: z.custom<string>().optional(),
    description: z.custom<string>().optional(),
    currency: z.custom<string>().optional(),
  })
  .passthrough();

/** List payment links for a deal. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    // A payment link belongs to a deal, so it answers to both switches: Deals
    // (the feature it lives in) and Super Payments (what raises the link).
    const off = (await guardPlugin("deals")) ?? (await guardPlugin("superpayments"));
    if (off) return off;
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "invalid id" }, { status: 400 });
    // Same ownership rule as editing the deal itself. Without it a sales seat
    // could count upwards through deal ids and read every payment link raised
    // in the business — amount, billing email and description on each.
    const owner = await loadDealOwnership(id);
    if (!owner) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (!mayActOnDeal(user, owner)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
    return NextResponse.json({ links: await listPaymentLinksForDeal(id) });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Raise a Super Payments payment link for a deal. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    // A payment link belongs to a deal, so it answers to both switches: Deals
    // (the feature it lives in) and Super Payments (what raises the link).
    const off = (await guardPlugin("deals")) ?? (await guardPlugin("superpayments"));
    if (off) return off;
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "invalid id" }, { status: 400 });

    const deal = await getDealById(id);
    if (!deal) return NextResponse.json({ error: "Deal not found." }, { status: 404 });
    // THE MONEY ONE. This raises a REAL Super Payments link against a real
    // customer, with an amount and a billing email taken from the body. With
    // only a role check, any sales seat could raise one on a colleague's deal
    // and direct the payment request wherever they liked. Every other
    // deal-derived route enforces this; one definition, in deal-access.ts.
    const owner = await loadDealOwnership(id);
    if (!owner) return NextResponse.json({ error: "Deal not found." }, { status: 404 });
    if (!mayActOnDeal(user, owner)) return NextResponse.json({ error: "forbidden" }, { status: 403 });

    const parsed = await parseBody(req, createLinkSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const amount = Number(b.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "Enter an amount greater than zero." }, { status: 400 });
    }
    const amountMinor = Math.round(amount * 100);

    const link = await createPaymentLink(
      {
        dealId: id,
        customerKey: deal.customerKey,
        email: b.email?.trim() || null,
        description: b.description?.trim() || deal.title,
        amountMinor,
        currency: b.currency,
      },
      user.id,
    );
    await audit({
      userId: user.id,
      action: "payment_link.create",
      entity: "deal",
      entityId: id,
      detail: { amountMinor, provider: "superpayments", linkId: link.providerLinkId },
    });
    return NextResponse.json({ ok: true, link });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    console.error("[deals/payment-link] failed:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status });
  }
}
