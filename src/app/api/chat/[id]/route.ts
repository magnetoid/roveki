import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { replyToSession, closeSession } from "@/lib/chat/chat";
import { getUserPreferences } from "@/lib/crm/preferences";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const replySchema = z
  .object({
    action: z.custom<string>().optional(), // route only compares against "close"
    body: z.unknown().optional(), // route coerces via String(b.body ?? "")
  })
  .passthrough();

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const off = await guardPlugin("livechat");
    if (off) return off;
    const user = await requireUser();
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });
    const parsed = await parseBody(req, replySchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    if (b.action === "close") {
      await closeSession(id);
      await audit({ userId: user.id, action: "chat.close", entity: "chat", entityId: String(id) });
      return NextResponse.json({ ok: true });
    }

    const body = String(b.body ?? "").trim();
    if (!body) return NextResponse.json({ error: "Message is required." }, { status: 400 });
    const prefs = await getUserPreferences(user.id);
    const r = await replyToSession(id, user.id, body, { autoAssign: prefs.chatAutoAssign === true });
    if (!r.ok) return NextResponse.json({ error: "Session not found." }, { status: 404 });
    await audit({ userId: user.id, action: "chat.reply", entity: "chat", entityId: String(id) });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[chat] reply failed:" });
  }
}
