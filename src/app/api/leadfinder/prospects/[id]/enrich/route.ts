import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";
import { enrichProspectById } from "@/lib/growth/prospects";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";
// Website scans fetch third-party pages — allow headroom beyond the default.
export const maxDuration = 60;

/** Enrich one prospect: scan its website for emails/socials, plus Hunter.io
 * and Companies House when those keys are configured. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("leadfinder");
    if (off) return off;
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "invalid id" }, { status: 400 });

    const row = await enrichProspectById(id);
    if (!row) return NextResponse.json({ error: "Prospect not found." }, { status: 404 });
    await audit({
      userId: user.id,
      action: "prospect.enrich",
      entity: "lead_prospect",
      entityId: id,
      detail: { emails: row.emails.length, sources: row.enrichment?.sources ?? [] },
    });
    return NextResponse.json({ ok: true, prospect: row });
  } catch (err) {
    return handleApiError(err, { tag: "[leadfinder/enrich] failed:" });
  }
}
