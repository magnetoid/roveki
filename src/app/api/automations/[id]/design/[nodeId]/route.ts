import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { getAutomation, updateStepContent, upsertStepDesign, CanvasError } from "@/lib/automation/store";

export const dynamic = "force-dynamic";

const designSchema = z
  .object({
    body: z.unknown().optional(), // route hand-validates typeof === "string" below
    designDoc: z.unknown().optional(), // free-form GrapesJS project JSON
  })
  .passthrough();

/**
 * Save the email designer's output into ONE automation send step: `body` gets
 * the compiled HTML (what the engine sends), the GrapesJS project JSON goes to
 * the side table so the design re-opens editable. Runs through the content
 * lane (updateStepContent) — safe on LIVE flows because it can only change
 * this node's subject/body, never the compiled structure the append-only lock
 * protects.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; nodeId: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("automation");
    if (pluginOff) return pluginOff;
    const p = await params;
    const id = Number(p.id);
    const nodeId = decodeURIComponent(p.nodeId);
    if (!Number.isFinite(id) || !nodeId) return NextResponse.json({ error: "invalid id" }, { status: 400 });

    const parsed = await parseBody(req, designSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    if (typeof body.body !== "string" || !body.body.trim()) {
      return NextResponse.json({ error: "body is required" }, { status: 400 });
    }

    const automation = await getAutomation(id);
    if (!automation) return NextResponse.json({ error: "not found" }, { status: 404 });

    await updateStepContent(id, nodeId, { body: body.body, designed: true });
    if (body.designDoc !== undefined) await upsertStepDesign(id, nodeId, body.designDoc, user.id);

    await audit({
      userId: user.id,
      action: "automation.step_design_saved",
      entity: "automation",
      entityId: id,
      detail: { nodeId },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof CanvasError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return handleApiError(err, { tag: "[automations] step design save failed:" });
  }
}
