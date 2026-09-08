import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";
import { getCallById } from "@/lib/calls/calls";
import { fetchRecordingAudio } from "@/lib/twilio/voice";

export const dynamic = "force-dynamic";

/** Stream a call recording. Twilio media URLs need account auth, so the
 * browser plays this proxied route instead of hitting Twilio directly. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireRole(...ROLE_SETS.supportUp);
    const off = await guardPlugin("calls");
    if (off) return off;
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "invalid id" }, { status: 400 });
    const call = await getCallById(id);
    if (!call?.recordingUrl) return NextResponse.json({ error: "No recording for this call." }, { status: 404 });

    const upstream = await fetchRecordingAudio(call.recordingUrl);
    if (!upstream.ok || !upstream.body) {
      return NextResponse.json({ error: "Recording unavailable." }, { status: 502 });
    }
    return new Response(upstream.body, {
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "private, max-age=3600",
        "Content-Disposition": `inline; filename="call-${id}.mp3"`,
      },
    });
  } catch (err) {
    return handleApiError(err, { tag: "[calls/recording] failed:" });
  }
}
