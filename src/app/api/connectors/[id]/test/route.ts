import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { getConnector, testConnector, type ConnectorId } from "@/lib/connectors/registry";
import { audit } from "@/lib/audit";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";
// Some checks (IMAP login, Lead Finder's three services) take a few seconds.
export const maxDuration = 60;

/** Run one connector's live test; the result also updates its widget light. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const { id } = await params;
    if (!getConnector(id)) return NextResponse.json({ error: "Unknown connector." }, { status: 400 });
    const result = await testConnector(id as ConnectorId);
    await audit({ userId: user.id, action: "connector.test", entity: "connector", entityId: id, detail: result });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err, { tag: "[connectors/test] failed:", message: "Test failed." });
  }
}
