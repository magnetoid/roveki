import { NextResponse } from "next/server";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { guardPlugin } from "@/lib/plugins";
import { refreshInvoice, loadInvoiceForAccess, mayActOnInvoice } from "@/lib/billing/invoices";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    // Same roles as the rest of /api/invoices — refresh pulls live billing data
    // from Stripe, which the commerce-blind roles must not see.
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("stripe");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "Bad invoice id." }, { status: 400 });
    // Same ownership guard as void and send. This route RETURNS the invoice, so
    // without it a sales account could count upwards through invoice ids and read
    // every amount, billing email and deal in the system — the same id-walk as
    // those two, in read form, and the only route that hands back an arbitrary
    // invoice by id (there is no GET on the collection). It also fires a Stripe
    // call per probe.
    const access = await loadInvoiceForAccess(id);
    if (!access) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (!mayActOnInvoice(user, access.invoice, access.deal)) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const invoice = await refreshInvoice(id);
    return NextResponse.json({ ok: true, invoice });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    console.error("[invoices/refresh] failed:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status });
  }
}
