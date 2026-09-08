import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { markConversationRead, type ConversationKind } from "@/lib/messaging/inbox-state";

export const dynamic = "force-dynamic";

const KINDS = ["customer", "chat", "unknown"] as const;

const readSchema = z
  .object({
    kind: z.custom<string>().optional(), // route allowlists against KINDS itself
    refKey: z.unknown().optional(), // route typeof-guards + trims/caps itself
  })
  .passthrough();

/** Move the caller's read watermark for one conversation to now (fired when a
 * thread is opened in the hub). Per-user; no audit — it's a view event. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = await parseBody(req, readSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const kind = KINDS.includes(b.kind as (typeof KINDS)[number]) ? (b.kind as ConversationKind) : null;
    const refKey = typeof b.refKey === "string" ? b.refKey.trim().slice(0, 300) : "";
    if (!kind || !refKey) return NextResponse.json({ error: "kind and refKey are required" }, { status: 400 });
    await markConversationRead(user.id, kind, refKey);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[api/conversations/read] failed:" });
  }
}
