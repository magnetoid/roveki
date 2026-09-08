import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { parseBody } from "@/lib/net/parse-body";
import { createInvoice } from "@/lib/billing/invoices";
import { mayActOnDeal, loadDealOwnership } from "@/lib/crm/deal-access";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import type { InvoiceLineItem } from "@/lib/stripe/types";

export const dynamic = "force-dynamic";

// Laxness mirror — the route's own Number()/String() coercions and 400s do the
// real validation, exactly as before.
const createSchema = z
  .object({
    dealId: z.unknown().optional(), // route coerces via Number(b.dealId) and 400s when invalid
    customerKey: z.custom<string>().optional(),
    email: z.unknown().optional(), // route coerces via String(b.email ?? "") and 400s without "@"
    name: z.custom<string>().optional(),
    currency: z.custom<string>().optional(),
    memo: z.custom<string>().optional(),
    dueDays: z.unknown().optional(), // route coerces via Number(b.dueDays)
    lineItems: z.custom<InvoiceLineItem[]>().optional(), // route Array.isArray-guards + coerces each row
  })
  .passthrough();

export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("stripe");
    if (off) return off;
    const parsed = await parseBody(req, createSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    // Every invoice is raised from a deal (the standalone Invoices section was
    // folded into Deals). Require and validate the deal.
    const dealId = Number(b.dealId);
    if (!Number.isInteger(dealId) || dealId <= 0) {
      return NextResponse.json({ error: "An invoice must be created from a deal." }, { status: 400 });
    }
    // The deal id arrives in the body and was never checked, so a sales account
    // could raise an invoice — and, with Stripe on, a real Stripe draft against a
    // real customer — on a colleague's deal. Same rule as editing the deal
    // itself; a deal that doesn't exist is refused rather than treated as
    // unowned, because absence must not read as permission.
    const deal = await loadDealOwnership(dealId);
    if (!deal) return NextResponse.json({ error: "Deal not found." }, { status: 404 });
    if (!mayActOnDeal(user, deal)) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const email = String(b.email ?? "").trim();
    if (!email.includes("@")) {
      return NextResponse.json({ error: "A billing email is required." }, { status: 400 });
    }
    const lineItems = (Array.isArray(b.lineItems) ? b.lineItems : [])
      .map((l) => ({
        description: String(l?.description ?? "").trim(),
        // Whole units only — Stripe invoice items take integer quantities, and
        // the mirrored lineItems must match what Stripe bills.
        quantity: Math.round(Number(l?.quantity) || 0),
        unitAmount: Number(l?.unitAmount) || 0,
      }))
      .filter((l) => l.description && l.quantity > 0);
    if (!lineItems.length) {
      return NextResponse.json({ error: "Add at least one line item." }, { status: 400 });
    }
    if (lineItems.some((l) => l.unitAmount < 0)) {
      return NextResponse.json({ error: "Unit prices can't be negative." }, { status: 400 });
    }
    const dueDaysNum = Number(b.dueDays);
    const dueDays = Number.isFinite(dueDaysNum) && dueDaysNum > 0 ? Math.min(Math.round(dueDaysNum), 365) : undefined;

    const invoice = await createInvoice(
      {
        dealId,
        customerKey: b.customerKey,
        email,
        name: b.name,
        currency: b.currency,
        memo: b.memo,
        dueDays,
        lineItems,
      },
      user.id,
    );
    await audit({
      userId: user.id,
      action: "invoice.create",
      entity: "invoice",
      entityId: String(invoice.id),
      detail: { email, total: invoice.total, stripe: Boolean(invoice.stripeInvoiceId) },
    });
    return NextResponse.json({ ok: true, invoice });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    console.error("[invoices/create] failed:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status });
  }
}
