import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { listAutomations, createAutomation, validateInput, type AutomationInput } from "@/lib/automation/store";

export const dynamic = "force-dynamic";

// Whole-body cast (validateInput does the real validation); mirror it as-is.
const createSchema = z.custom<Partial<AutomationInput>>();

export async function GET() {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("automation");
    if (pluginOff) return pluginOff;
    return NextResponse.json({ automations: await listAutomations() });
  } catch (err) {
    return handleApiError(err, { tag: "[automations] list failed:" });
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("automation");
    if (pluginOff) return pluginOff;
    const parsed = await parseBody(req, createSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const err = validateInput(b);
    if (err) return NextResponse.json({ error: err }, { status: 400 });
    const id = await createAutomation(b as AutomationInput, user.id);
    await audit({ userId: user.id, action: "automation.create", entity: "automation", entityId: id, detail: { name: b.name } });
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return handleApiError(err, { tag: "[automations] create failed:" });
  }
}
