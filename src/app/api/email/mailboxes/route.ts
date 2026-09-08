import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { listMyMailboxes, createMailbox, parseMailboxInput } from "@/lib/email/accounts";

export const dynamic = "force-dynamic";

// Whole body goes straight into parseMailboxInput(raw: unknown), which does all
// the coercion itself — mirror that total laxness.
const mailboxSchema = z.unknown();

/** The current user's own private mailboxes (never anyone else's). */
export async function GET() {
  try {
    const user = await requireUser();
    return NextResponse.json({ mailboxes: await listMyMailboxes(user.id) });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Connect a new private mailbox for the current user. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = await parseBody(req, mailboxSchema);
    if (!parsed.ok) return parsed.response;
    const input = parseMailboxInput(parsed.data);
    if (!input.imapHost || !input.imapUser || !input.smtpHost || !input.smtpUser) {
      return NextResponse.json({ error: "IMAP and SMTP host + username are required." }, { status: 400 });
    }
    if (!input.imapPassword || !input.smtpPassword) {
      return NextResponse.json({ error: "IMAP and SMTP passwords are required to connect a mailbox." }, { status: 400 });
    }
    const mailbox = await createMailbox(user.id, input);
    return NextResponse.json({ ok: true, mailbox });
  } catch (err) {
    return handleApiError(err, { tag: "[email/mailboxes] create failed:" });
  }
}
