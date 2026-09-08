import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { setConversationDone, setConversationAssignee, type ConversationKind } from "@/lib/messaging/inbox-state";
import { notifySafe } from "@/lib/messaging/notify";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const KINDS = ["customer", "chat", "unknown"] as const;

const stateSchema = z
  .object({
    kind: z.custom<string>().optional(), // route allowlists against KINDS itself
    refKey: z.unknown().optional(), // route typeof-guards + trims/caps itself
    action: z.custom<string>().optional(), // route compares against its action set
    assigneeId: z.custom<number | null>().optional(), // route Number.isInteger-guards
  })
  .passthrough();

/** Triage a conversation: mark done / reopen / assign / unassign.
 * Body: { kind, refKey, action, assigneeId? }. Any signed-in inbox user may
 * triage (same audience that can read + reply in the hub). */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = await parseBody(req, stateSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const kind = KINDS.includes(b.kind as (typeof KINDS)[number]) ? (b.kind as ConversationKind) : null;
    const refKey = typeof b.refKey === "string" ? b.refKey.trim().slice(0, 300) : "";
    if (!kind || !refKey) return NextResponse.json({ error: "kind and refKey are required" }, { status: 400 });

    if (b.action === "done" || b.action === "reopen") {
      await setConversationDone(kind, refKey, b.action === "done");
    } else if (b.action === "assign") {
      const assigneeId = Number.isInteger(b.assigneeId) && (b.assigneeId as number) > 0 ? (b.assigneeId as number) : null;
      await setConversationAssignee(kind, refKey, assigneeId);
      if (assigneeId && assigneeId !== user.id) {
        await notifySafe([assigneeId], {
          type: "conversation_assigned",
          title: "Conversation assigned to you",
          body: `${user.name ?? user.email} assigned you a conversation.`,
          href: "/inbox",
        });
      }
    } else {
      return NextResponse.json({ error: "unknown action" }, { status: 400 });
    }

    await audit({
      userId: user.id,
      action: `conversation.${b.action}`,
      entity: "conversation",
      entityId: `${kind}:${refKey}`,
      detail: b.action === "assign" ? { assigneeId: b.assigneeId ?? null } : undefined,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[api/conversations/state] failed:" });
  }
}
