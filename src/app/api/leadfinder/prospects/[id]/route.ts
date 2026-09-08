import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { deleteProspect, getProspectById, setProspectStatus } from "@/lib/growth/prospects";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

const patchSchema = z
  .object({
    status: z.custom<string>().optional(), // route checks === "new" / "dismissed" itself
  })
  .passthrough();

/** Dismiss / restore a prospect (imported prospects are terminal). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("leadfinder");
    if (off) return off;
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: "invalid id" }, { status: 400 });

    const parsed = await parseBody(req, patchSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    if (b.status !== "new" && b.status !== "dismissed") {
      return NextResponse.json({ error: "status must be 'new' or 'dismissed'." }, { status: 400 });
    }
    const row = await setProspectStatus(id, b.status);
    if (!row) return NextResponse.json({ error: "Prospect not found (or already imported)." }, { status: 404 });
    await audit({ userId: user.id, action: `prospect.${b.status === "dismissed" ? "dismiss" : "restore"}`, entity: "lead_prospect", entityId: id });
    return NextResponse.json({ ok: true, prospect: row });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Delete a prospect outright. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("leadfinder");
    if (off) return off;
    const id = parseId((await params).id);
    if (!id) return NextResponse.json({ error: "invalid id" }, { status: 400 });
    const row = await getProspectById(id);
    if (!row) return NextResponse.json({ error: "Prospect not found." }, { status: 404 });
    await deleteProspect(id);
    await audit({ userId: user.id, action: "prospect.delete", entity: "lead_prospect", entityId: id, detail: { name: row.name } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
