import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { approveProposal, rejectProposal } from "@/lib/janus/proposals";
import { findTool } from "@/lib/janus/tools";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const schema = z.object({ decision: z.enum(["approve", "reject"]), note: z.string().max(500).optional() });

/** A person decides one of Janus's proposals. Manager and up: these are the
 * actions the owner chose to keep behind a click — sending, bulk changes,
 * deleting — so the click belongs to someone accountable for them. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "invalid id" }, { status: 400 });
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.response;
    const by = { userId: user.id, note: parsed.data.note };
    const d = parsed.data.decision === "approve" ? await approveProposal(id, by, findTool) : await rejectProposal(id, by);
    if (d.ok) return NextResponse.json({ ok: true, status: d.status });
    // 409: someone else decided it, or it expired. 422: approved, but the action
    // could not be done (the customer opted out, the record is gone).
    return NextResponse.json({ error: d.error, status: d.status }, { status: d.status === "conflict" ? 409 : 422 });
  } catch (err) {
    return handleApiError(err, { tag: "[janus] decision failed:" });
  }
}
