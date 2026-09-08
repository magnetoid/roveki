import { NextResponse } from "next/server";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { guardPlugin } from "@/lib/plugins";
import { voidInvoice, loadInvoiceForAccess, mayActOnInvoice } from "@/lib/billing/invoices";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("stripe");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "Bad invoice id." }, { status: 400 });
    // Ownership, mirroring the deal guard. Without it a sales account could walk
    // invoice ids and void a colleague's invoice — reversing revenue on a deal
    // that isn't theirs.
    const access = await loadInvoiceForAccess(id);
    if (!access) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (!mayActOnInvoice(user, access.invoice, access.deal)) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const invoice = await voidInvoice(id);
    await audit({
      userId: user.id,
      action: "invoice.void",
      entity: "invoice",
      entityId: String(id),
      detail: { number: invoice.number },
    });
    return NextResponse.json({ ok: true, invoice });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    console.error("[invoices/void] failed:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status });
  }
}
