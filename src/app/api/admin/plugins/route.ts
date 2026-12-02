import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { pluginEnabledMap, setPluginEnabled } from "@/lib/settings";
import { getPlugin, pluginBlockedBy } from "@/lib/plugins";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const toggleSchema = z
  .object({
    id: z.unknown().optional(), // route coerces via String(b.id ?? "")
    enabled: z.unknown().optional(), // route coerces via Boolean(b.enabled)
  })
  .passthrough();

/** Toggle a plugin on/off (Super Admin → Plugins). */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, toggleSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const id = String(b.id ?? "");
    if (!getPlugin(id)) return NextResponse.json({ error: "Unknown plugin." }, { status: 400 });
    const blocked = pluginBlockedBy(id, await pluginEnabledMap());
    if (blocked) return NextResponse.json({ error: `Turn on ${blocked} first.` }, { status: 409 });
    const enabled = Boolean(b.enabled);
    await setPluginEnabled(id, enabled);
    await audit({
      userId: user.id,
      action: "plugin.toggle",
      entity: "plugin",
      entityId: id,
      detail: { enabled },
    });
    return NextResponse.json({ ok: true, id, enabled });
  } catch (err) {
    return handleApiError(err, { tag: "[admin/plugins] failed:" });
  }
}
