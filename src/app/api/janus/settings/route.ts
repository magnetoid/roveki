import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { setJanusConnection, setJanusReadOnly, setJanusRoutinesEnabled } from "@/lib/janus/settings";

export const dynamic = "force-dynamic";

const schema = z.object({
  readOnly: z.boolean().optional(),
  routinesEnabled: z.boolean().optional(),
  url: z.string().max(300).optional(),
  apiKey: z.string().max(300).optional(),
});

/** Janus's switches and connection. Admin only. The API key is write-only: it
 * can be set or cleared here and is never returned by any route. */
export async function POST(req: Request) {
  try {
    const admin = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    try {
      if (b.url !== undefined || b.apiKey !== undefined) await setJanusConnection({ url: b.url, apiKey: b.apiKey });
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : "Could not save the connection." }, { status: 400 });
    }
    if (b.readOnly !== undefined) await setJanusReadOnly(b.readOnly);
    if (b.routinesEnabled !== undefined) await setJanusRoutinesEnabled(b.routinesEnabled);
    await audit({
      userId: admin.id,
      action: "janus.settings",
      entity: "settings",
      // Which fields changed, never the key itself.
      detail: { readOnly: b.readOnly, routinesEnabled: b.routinesEnabled, url: b.url, apiKeyChanged: b.apiKey !== undefined },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[janus] settings failed:" });
  }
}
