import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";
import { analyzeCall } from "@/lib/calls/call-insights";
import { aiRateLimit } from "@/lib/net/ai-rate";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";
// One model call over a long transcript — allow headroom.
export const maxDuration = 60;

/** (Re)generate AI insights for a call — summary, action items, follow-up draft. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.supportUp);
    const off = await guardPlugin("calls");
    if (off) return off;
    // One model call over a long transcript — cap per user like every other AI
    // route (this one was unbounded token spend, audit #8).
    const limited = await aiRateLimit(user.id, "call-analyze", 20);
    if (limited) return limited;
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "invalid id" }, { status: 400 });

    const call = await analyzeCall(id);
    if (!call) return NextResponse.json({ error: "Call not found." }, { status: 404 });
    if (call.transcriptStatus !== "done") {
      return NextResponse.json({ error: "No transcript to analyze yet." }, { status: 400 });
    }
    if (call.aiStatus === "unconfigured") {
      return NextResponse.json(
        { error: "No AI provider configured — add a key in Settings → Connectors → AI." },
        { status: 503 },
      );
    }
    if (call.aiStatus === "failed") {
      return NextResponse.json({ error: "Analysis failed — try again." }, { status: 502 });
    }
    await audit({ userId: user.id, action: "call.analyze", entity: "call", entityId: id });
    return NextResponse.json({ ok: true, call });
  } catch (err) {
    return handleApiError(err, { tag: "[calls/analyze] failed:" });
  }
}
