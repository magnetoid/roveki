import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { updateMailbox, deleteMailbox, parseMailboxInput } from "@/lib/email/accounts";

export const dynamic = "force-dynamic";

// Whole body goes straight into parseMailboxInput(raw: unknown), which does all
// the coercion itself — mirror that total laxness.
const mailboxSchema = z.unknown();

/** Update a mailbox the current user owns (ownership enforced in the lib). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });
    const parsed = await parseBody(req, mailboxSchema);
    if (!parsed.ok) return parsed.response;
    const input = parseMailboxInput(parsed.data);
    if (!input.imapHost || !input.imapUser || !input.smtpHost || !input.smtpUser) {
      return NextResponse.json({ error: "IMAP and SMTP host + username are required." }, { status: 400 });
    }
    const mailbox = await updateMailbox(user.id, id, input);
    return NextResponse.json({ ok: true, mailbox });
  } catch (err) {
    return handleApiError(err, { tag: "[email/mailboxes] update failed:" });
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const id = Number((await params).id);
    if (!Number.isInteger(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });
    await deleteMailbox(user.id, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
