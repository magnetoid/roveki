import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { listLandingPages, createLandingPage, SlugError, type CreateLandingInput } from "@/lib/landing/store";

export const dynamic = "force-dynamic";

// Whole-body cast (the route 400s on a missing name; createLandingPage handles
// the rest); mirror it as-is.
const createSchema = z.custom<Partial<CreateLandingInput>>();

export async function GET() {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("landing-pages");
    if (off) return off;
    return NextResponse.json({ pages: await listLandingPages() });
  } catch (err) {
    return handleApiError(err, { tag: "[landing-pages] list failed:" });
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("landing-pages");
    if (off) return off;
    const parsed = await parseBody(req, createSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    if (!b.name?.trim()) return NextResponse.json({ error: "Name is required" }, { status: 400 });
    const id = await createLandingPage(
      { name: b.name, slug: b.slug, html: b.html, css: b.css, doc: b.doc, seo: b.seo ?? null, form: b.form ?? null },
      user.id,
    );
    await audit({ userId: user.id, action: "landing.create", entity: "landing_page", entityId: id, detail: { name: b.name } });
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    if (err instanceof SlugError) return NextResponse.json({ error: err.message }, { status: 400 });
    return handleApiError(err, { tag: "[landing-pages] create failed:" });
  }
}
