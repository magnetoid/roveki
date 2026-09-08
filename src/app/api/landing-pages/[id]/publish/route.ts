import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { getLandingPage, setLandingStatus } from "@/lib/landing/store";

export const dynamic = "force-dynamic";

const publishSchema = z
  .object({
    action: z.unknown().optional(), // route maps === "publish"/"unpublish"/"archive" itself
  })
  .passthrough();

/** Publish / unpublish / archive a page (manager+). body: { action }. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const off = await guardPlugin("landing-pages");
    if (off) return off;
    const id = Number((await params).id);
    const parsed = await parseBody(req, publishSchema);
    if (!parsed.ok) return parsed.response;
    const { action } = parsed.data;
    const status = action === "publish" ? "published" : action === "unpublish" ? "draft" : action === "archive" ? "archived" : null;
    if (!status) return NextResponse.json({ error: "bad action" }, { status: 400 });

    const page = await getLandingPage(id);
    if (!page) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (status === "published" && !page.html.trim()) {
      return NextResponse.json({ error: "Design the page before publishing it." }, { status: 400 });
    }
    await setLandingStatus(id, status);
    await audit({ userId: user.id, action: "landing.publish", entity: "landing_page", entityId: id, detail: { status } });
    return NextResponse.json({ ok: true, status });
  } catch (err) {
    return handleApiError(err, { tag: "[landing-pages] publish failed:" });
  }
}
