import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { personalMailboxViewer } from "@/lib/email/accounts";
import { listConversations } from "@/lib/messaging/inbox";
import { annotateConversations } from "@/lib/messaging/inbox-state";

export const dynamic = "force-dynamic";

/** The conversation list, scoped to the caller's mailbox visibility and
 * annotated with triage state (unread / open-done / assignee). `?status=`
 * filters server-side; Mine/Unassigned view filtering happens client-side so
 * tab switches are instant. */
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const url = new URL(req.url);
    const channel = url.searchParams.get("channel") || undefined;
    const status = url.searchParams.get("status"); // open | done | (absent = all)
    const conversations = await annotateConversations(
      await listConversations(personalMailboxViewer(user), { channel }),
      user.id,
    );
    const filtered =
      status === "open" || status === "done" ? conversations.filter((c) => c.convStatus === status) : conversations;
    return NextResponse.json({ conversations: filtered });
  } catch (err) {
    return handleApiError(err, { tag: "[api/conversations] failed:" });
  }
}
