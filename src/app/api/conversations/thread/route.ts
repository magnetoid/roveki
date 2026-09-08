import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { personalMailboxViewer } from "@/lib/email/accounts";
import { getConversationThread, getConversationContext } from "@/lib/messaging/inbox";

export const dynamic = "force-dynamic";

/** The full message timeline + (for known customers) the details-rail context
 * behind one selected conversation. Mailbox visibility is enforced server-side. */
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const viewer = personalMailboxViewer(user);
    const url = new URL(req.url);
    const kind = url.searchParams.get("kind");
    if (kind !== "customer" && kind !== "unknown" && kind !== "chat") {
      return NextResponse.json({ error: "bad kind" }, { status: 400 });
    }
    const customerKey = url.searchParams.get("key") || undefined;
    const channel = url.searchParams.get("channel") || undefined;
    const sender = url.searchParams.get("sender") ?? undefined;
    const sessionIdRaw = url.searchParams.get("sessionId");
    const sessionId = sessionIdRaw ? Number(sessionIdRaw) : undefined;

    const messages = await getConversationThread(viewer, { kind, customerKey, channel, sender, sessionId });
    const context = kind === "customer" && customerKey ? await getConversationContext(customerKey) : null;
    return NextResponse.json({ messages, context });
  } catch (err) {
    return handleApiError(err, { tag: "[api/conversations/thread] failed:" });
  }
}
