import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS, atLeastRole } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { getLandingPage, updateLandingPage, deleteLandingPage, SlugError, type LandingPatch } from "@/lib/landing/store";

export const dynamic = "force-dynamic";

// Whole-body cast (updateLandingPage validates the patch); mirror it as-is.
const patchSchema = z.custom<LandingPatch>();

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("landing-pages");
    if (off) return off;
    const gid = Number((await params).id);
    if (!Number.isInteger(gid)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const page = await getLandingPage(gid);
    if (!page) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json({ page });
  } catch (err) {
    return handleApiError(err, { tag: "[landing-pages] get failed:" });
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("landing-pages");
    if (off) return off;
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const parsed = await parseBody(req, patchSchema);
    if (!parsed.ok) return parsed.response;
    const patch = parsed.data;
    // Editing a PUBLISHED page is a manager action, because publishing is.
    //
    // Publishing (../publish) and deleting are both managerUp; editing was
    // salesUp with no look at the row, so the approval gate was bypassable by
    // never publishing anything: take a page a manager has already published
    // and rewrite its html, css and slug. /p/[slug] is force-dynamic and
    // injects both as raw markup, so the change is live on the public brand
    // domain on the next request — and repointing the slug 404s the URL that is
    // in the running campaign.
    //
    // The builder already redirects away from a published page, but that is
    // client-side and the designer and Settings tab don't do it at all. The
    // server is the only place this can actually hold.
    const existing = await getLandingPage(id);
    if (!existing) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (existing.status === "published" && !atLeastRole(user.role, "manager")) {
      return NextResponse.json(
        { error: "This page is published. Ask a manager to edit it, or unpublish it first.", reason: "published" },
        { status: 403 },
      );
    }
    await updateLandingPage(id, patch);
    await audit({ userId: user.id, action: "landing.update", entity: "landing_page", entityId: id, detail: { keys: Object.keys(patch) } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof SlugError) return NextResponse.json({ error: err.message }, { status: 400 });
    return handleApiError(err, { tag: "[landing-pages] update failed:" });
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp); // manager+
    const off = await guardPlugin("landing-pages");
    if (off) return off;
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    await deleteLandingPage(id);
    await audit({ userId: user.id, action: "landing.delete", entity: "landing_page", entityId: id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[landing-pages] delete failed:" });
  }
}
