import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { importProspect } from "@/lib/growth/prospects";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

// Pure laxness mirror of the old cast — the route 400s on a missing email and
// importProspect handles the rest.
const importSchema = z
  .object({
    email: z.custom<string>().optional(),
    firstName: z.custom<string | null>().optional(),
    lastName: z.custom<string | null>().optional(),
    customerType: z.custom<string | null>().optional(),
  })
  .passthrough();

/** Import a prospect as a CRM contact (or link it to an existing customer
 * when the email is already known). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("leadfinder");
    if (off) return off;
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "invalid id" }, { status: 400 });

    const parsed = await parseBody(req, importSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const email = b.email?.trim();
    if (!email) return NextResponse.json({ error: "Pick or enter an email for the contact." }, { status: 400 });

    const { customerKey, existed } = await importProspect(
      id,
      { email, firstName: b.firstName, lastName: b.lastName, customerType: b.customerType },
      user.id,
    );
    await audit({
      userId: user.id,
      action: "prospect.import",
      entity: "lead_prospect",
      entityId: id,
      detail: { customerKey, existed },
    });
    return NextResponse.json({ ok: true, customerKey, existed });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    console.error("[leadfinder/import] failed:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status });
  }
}
