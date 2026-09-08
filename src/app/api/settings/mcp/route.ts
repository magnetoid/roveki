import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { getMcpReadOnly, setMcpReadOnly } from "@/lib/settings";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const mcpSchema = z
  .object({ readOnly: z.unknown().optional() }) // route checks === true
  .passthrough();

/** Current MCP read-only state. Super-admin only. */
export async function GET() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    return NextResponse.json({ readOnly: await getMcpReadOnly() });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Toggle whether the MCP server allows its write tools. Super-admin only; audited. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, mcpSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const readOnly = b.readOnly === true;
    await setMcpReadOnly(readOnly);
    await audit({
      userId: user.id,
      action: "admin.mcp.read_only",
      entity: "settings",
      entityId: "mcpReadOnly",
      detail: { readOnly },
    });
    return NextResponse.json({ ok: true, readOnly });
  } catch (err) {
    return handleApiError(err, { tag: "[settings/mcp] failed:" });
  }
}
