import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { getRoleAccess, setRoleAccess } from "@/lib/settings";
import { ROLES, NAV_SECTIONS, type NavSection, type RoleAccessOverrides, ROLE_SETS } from "@/lib/roles";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const roleAccessSchema = z
  .object({
    access: z.custom<RoleAccessOverrides>().optional(), // route sanitises per-key itself below
  })
  .passthrough();

/** Read the per-role section-visibility overrides. Super-admin only. */
export async function GET() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    return NextResponse.json({ access: await getRoleAccess() });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Replace the per-role section-visibility overrides. Super-admin only; audited.
 * Sanitised to known roles/sections + boolean values so a crafted body can't
 * write arbitrary keys into the credentials blob. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, roleAccessSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const raw = b.access ?? {};

    const clean: RoleAccessOverrides = {};
    for (const r of ROLES) {
      const row = raw[r];
      if (!row) continue;
      const cleanRow: Partial<Record<NavSection, boolean>> = {};
      for (const s of NAV_SECTIONS) {
        const v = row[s.id];
        if (typeof v === "boolean") cleanRow[s.id] = v;
      }
      if (Object.keys(cleanRow).length) clean[r] = cleanRow;
    }

    await setRoleAccess(clean);
    await audit({
      userId: user.id,
      action: "admin.role_access.set",
      entity: "settings",
      entityId: "roleAccess",
      detail: { roles: Object.keys(clean) },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[admin/role-access] failed:" });
  }
}
