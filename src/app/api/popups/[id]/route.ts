import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { guardPlugin } from "@/lib/plugins";
import { updatePopup, deletePopup, type PopupInput } from "@/lib/crm/tracking";
import { audit } from "@/lib/audit";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";

// Whole-body cast (fields picked by `"key" in b` + String/Number/Boolean coercion); mirror it as-is.
const patchSchema = z.custom<Record<string, unknown>>();

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const pluginOff = await guardPlugin("tracking");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    if (!Number.isFinite(id)) return NextResponse.json({ error: "Bad id" }, { status: 400 });
    const parsed = await parseBody(req, patchSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    const patch: Partial<PopupInput> = {};
    if ("name" in b) patch.name = String(b.name);
    if ("title" in b) patch.title = String(b.title);
    if ("enabled" in b) patch.enabled = Boolean(b.enabled);
    if ("trigger" in b) patch.trigger = String(b.trigger);
    if ("triggerValue" in b) patch.triggerValue = b.triggerValue == null || b.triggerValue === "" ? null : Number(b.triggerValue);
    if ("body" in b) patch.body = b.body == null ? null : String(b.body);
    if ("ctaText" in b) patch.ctaText = b.ctaText == null ? null : String(b.ctaText);
    if ("ctaUrl" in b) patch.ctaUrl = b.ctaUrl == null ? null : String(b.ctaUrl);

    const popup = await updatePopup(id, patch);
    if (!popup) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await audit({ userId: user.id, action: "popup.update", entity: "popup", entityId: id, detail: patch });
    return NextResponse.json({ ok: true, popup });
  } catch (err) {
    return handleApiError(err, { tag: "[popups/[id]] PATCH failed:" });
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const pluginOff = await guardPlugin("tracking");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    if (!Number.isFinite(id)) return NextResponse.json({ error: "Bad id" }, { status: 400 });
    const ok = await deletePopup(id);
    if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await audit({ userId: user.id, action: "popup.delete", entity: "popup", entityId: id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[popups/[id]] DELETE failed:" });
  }
}
