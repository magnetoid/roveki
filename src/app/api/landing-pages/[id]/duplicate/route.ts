import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { duplicateLandingPage, SlugError } from "@/lib/landing/store";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("landing-pages");
    if (off) return off;
    const id = Number((await params).id);
    const newId = await duplicateLandingPage(id, user.id);
    if (!newId) return NextResponse.json({ error: "not found" }, { status: 404 });
    await audit({ userId: user.id, action: "landing.duplicate", entity: "landing_page", entityId: newId, detail: { from: id } });
    return NextResponse.json({ ok: true, id: newId });
  } catch (err) {
    if (err instanceof SlugError) return NextResponse.json({ error: err.message }, { status: err.status });
    return handleApiError(err, { tag: "[landing-pages] duplicate failed:" });
  }
}
