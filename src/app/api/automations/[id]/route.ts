import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { getAutomation, updateAutomation, deleteAutomation, CanvasError, type AutomationPatch } from "@/lib/automation/store";

export const dynamic = "force-dynamic";

// Whole-body cast (updateAutomation validates the patch); mirror it as-is.
const patchSchema = z.custom<AutomationPatch>();

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("automation");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const automation = await getAutomation(id);
    if (!automation) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json({ automation });
  } catch (err) {
    return handleApiError(err, { tag: "[automations] get failed:" });
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("automation");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const parsed = await parseBody(req, patchSchema);
    if (!parsed.ok) return parsed.response;
    const patch = parsed.data;
    await updateAutomation(id, patch);
    await audit({ userId: user.id, action: "automation.update", entity: "automation", entityId: id, detail: { keys: Object.keys(patch) } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof CanvasError) return NextResponse.json({ error: err.message }, { status: 400 });
    return handleApiError(err, { tag: "[automations] update failed:" });
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("automation");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    await deleteAutomation(id);
    await audit({ userId: user.id, action: "automation.delete", entity: "automation", entityId: id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[automations] delete failed:" });
  }
}
