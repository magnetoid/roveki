import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { getMcpRoleAccess, setMcpRoleAccess } from "@/lib/settings";
import { ROLES, type McpRoleAccess, ROLE_SETS } from "@/lib/roles";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const mcpAccessSchema = z
  .object({
    access: z.custom<McpRoleAccess>().optional(), // route sanitises per-key itself below
  })
  .passthrough();

/** Read the per-role MCP-access overrides. Super-admin only. */
export async function GET() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    return NextResponse.json({ access: await getMcpRoleAccess() });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Replace the per-role MCP-access overrides. Super-admin only; audited.
 * Sanitised to known roles + boolean values so a crafted body can't write
 * arbitrary keys into the credentials blob. `admin` is never stored (always
 * allowed by roleCanUseMcp — an admin can't lock themselves out). */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, mcpAccessSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const raw = b.access ?? {};

    const clean: McpRoleAccess = {};
    for (const r of ROLES) {
      if (r === "admin") continue;
      const v = raw[r];
      if (typeof v === "boolean") clean[r] = v;
    }

    await setMcpRoleAccess(clean);
    await audit({
      userId: user.id,
      action: "admin.mcp_access.set",
      entity: "settings",
      entityId: "mcpRoleAccess",
      detail: { roles: Object.keys(clean) },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[admin/mcp-access] failed:" });
  }
}
