import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { saveVoiceSettings, type VoiceSettings } from "@/lib/settings";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

// Exact permissive twin of the old `as Partial<VoiceSettings>` cast —
// saveVoiceSettings does its own per-field validation/coercion.
const voicePatchSchema = z.custom<Partial<VoiceSettings>>();

/** Admin-only: save the Twilio voice/calls options (Settings → Twilio). */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, voicePatchSchema);
    if (!parsed.ok) return parsed.response;
    const patch = parsed.data;
    const voice = await saveVoiceSettings(patch);
    await audit({
      userId: user.id,
      action: "settings.voice.update",
      entity: "settings",
      entityId: "voice",
      detail: { keys: Object.keys(patch) },
    });
    return NextResponse.json({ ok: true, voice });
  } catch (err) {
    return handleApiError(err);
  }
}
