import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { updateTemplate, deleteTemplate, type TemplateInput } from "@/lib/messaging/templates-store";
import { audit } from "@/lib/audit";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";

// Whole-body cast (fields picked by `"key" in body` + String/Boolean coercion); mirror as-is.
const patchSchema = z.custom<Record<string, unknown>>();

/** Update a template. Manager+ only. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const id = Number((await params).id);
    if (!Number.isFinite(id)) return NextResponse.json({ error: "Bad id" }, { status: 400 });
    const parsed = await parseBody(req, patchSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;

    const patch: Partial<TemplateInput> = {};
    if ("name" in body) patch.name = String(body.name);
    if ("channel" in body) patch.channel = String(body.channel);
    if ("category" in body) patch.category = body.category == null ? null : String(body.category);
    if ("subject" in body) patch.subject = body.subject == null ? null : String(body.subject);
    if ("body" in body) patch.body = String(body.body);
    if ("format" in body) patch.format = String(body.format);
    if ("designDoc" in body) patch.designDoc = body.designDoc ?? null;
    if ("enabled" in body) patch.enabled = Boolean(body.enabled);

    const tpl = await updateTemplate(id, patch);
    if (!tpl) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await audit({ userId: user.id, action: "template.update", entity: "template", entityId: id, detail: patch });
    return NextResponse.json({ ok: true, template: tpl });
  } catch (err) {
    return handleApiError(err, { tag: "[templates/[id]] PATCH failed:" });
  }
}

/** Delete a template. Manager+ only. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const id = Number((await params).id);
    if (!Number.isFinite(id)) return NextResponse.json({ error: "Bad id" }, { status: 400 });
    const ok = await deleteTemplate(id);
    if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await audit({ userId: user.id, action: "template.delete", entity: "template", entityId: id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[templates/[id]] DELETE failed:" });
  }
}
