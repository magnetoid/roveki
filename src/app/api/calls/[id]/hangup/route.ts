import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";
import { getCallById, hangUpCall } from "@/lib/calls/calls";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/** Hang up a live call. Only the operator who placed it (or an admin) may end it. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.supportUp);
    const off = await guardPlugin("calls");
    if (off) return off;
    const callId = Number((await params).id);
    if (!Number.isInteger(callId) || callId <= 0) {
      return NextResponse.json({ error: "Bad call id." }, { status: 400 });
    }
    const row = await getCallById(callId);
    if (!row) return NextResponse.json({ error: "Call not found." }, { status: 404 });
    if (row.userId !== user.id && user.role !== "admin") {
      return NextResponse.json({ error: "You can't end that call." }, { status: 403 });
    }
    await hangUpCall(callId);
    await audit({ userId: user.id, action: "call.hangup", entity: "call", entityId: callId });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[calls/hangup] failed:" });
  }
}
