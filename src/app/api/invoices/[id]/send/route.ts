import { NextResponse } from "next/server";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { guardPlugin } from "@/lib/plugins";
import { sendInvoice, loadInvoiceForAccess, mayActOnInvoice } from "@/lib/billing/invoices";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("stripe");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "Bad invoice id." }, { status: 400 });
    // Ownership, mirroring the deal guard. This one EMAILS A CUSTOMER, so an
    // id-walk here doesn't just tamper with a colleague's record — it sends an
    // unapproved invoice out of the building, and that can't be recalled.
    const access = await loadInvoiceForAccess(id);
    if (!access) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (!mayActOnInvoice(user, access.invoice, access.deal)) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const invoice = await sendInvoice(id);
    await audit({
      userId: user.id,
      action: "invoice.send",
      entity: "invoice",
      entityId: String(id),
      detail: { number: invoice.number, email: invoice.email },
    });
    return NextResponse.json({ ok: true, invoice });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    console.error("[invoices/send] failed:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status });
  }
}
