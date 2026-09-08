import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { generateMcpKey, revokeMcpKey, getUserById } from "@/lib/auth/users";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/** Reveal the caller's own current MCP key (for "copy connection string with my
 * current token" without forcing a rotation). Owner-only by construction — the
 * key is read off the caller's session user — and audited. 404 when none. */
export async function GET() {
  try {
    const user = await requireUser();
    const full = await getUserById(user.id);
    if (!full?.mcpKey) return NextResponse.json({ error: "no key" }, { status: 404 });
    await audit({ userId: user.id, action: "mcp_key.reveal", entity: "user", entityId: user.id });
    return NextResponse.json({ ok: true, key: full.mcpKey });
  } catch (err) {
    return handleApiError(err, { tag: "[api/mcp-key] reveal failed:" });
  }
}

/** Generate (or rotate) the caller's personal MCP key. Returns the full key
 * exactly once — the UI tells the user to copy it now. */
export async function POST() {
  try {
    const user = await requireUser();
    const key = await generateMcpKey(user.id);
    await audit({ userId: user.id, action: "mcp_key.generate", entity: "user", entityId: user.id });
    return NextResponse.json({ ok: true, key });
  } catch (err) {
    return handleApiError(err, { tag: "[api/mcp-key] generate failed:" });
  }
}

/** Revoke the caller's personal MCP key. */
export async function DELETE() {
  try {
    const user = await requireUser();
    await revokeMcpKey(user.id);
    await audit({ userId: user.id, action: "mcp_key.revoke", entity: "user", entityId: user.id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[api/mcp-key] revoke failed:" });
  }
}
