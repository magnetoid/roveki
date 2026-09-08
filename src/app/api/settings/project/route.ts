import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { saveProjectPreferences, type ProjectPreferences } from "@/lib/crm/project-preferences";

export const dynamic = "force-dynamic";

// Exact permissive twin of the old `as Partial<ProjectPreferences>` cast —
// saveProjectPreferences does its own per-field validation/coercion.
const projectPatchSchema = z.custom<Partial<ProjectPreferences>>();

export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, projectPatchSchema);
    if (!parsed.ok) return parsed.response;
    const patch = parsed.data;
    const saved = await saveProjectPreferences(patch);
    await audit({
      userId: user.id,
      action: "settings.project_preferences.update",
      entity: "settings",
      entityId: "project_preferences",
      detail: { keys: Object.keys(patch) },
    });
    return NextResponse.json({ ok: true, preferences: saved });
  } catch (err) {
    return handleApiError(err, { tag: "[settings/project] save failed:" });
  }
}
