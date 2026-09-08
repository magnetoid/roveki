import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { testMailboxConnection, parseMailboxInput } from "@/lib/email/accounts";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Whole body goes straight into parseMailboxInput(raw: unknown), which does all
// the coercion itself — mirror that total laxness.
const mailboxSchema = z.unknown();

/** Test IMAP + SMTP connectivity for entered credentials before saving. */
export async function POST(req: Request) {
  try {
    await requireUser();
    const parsed = await parseBody(req, mailboxSchema);
    if (!parsed.ok) return parsed.response;
    const input = parseMailboxInput(parsed.data);
    if (!input.imapHost || !input.imapUser || !input.imapPassword || !input.smtpHost || !input.smtpUser || !input.smtpPassword) {
      return NextResponse.json({ error: "Fill in IMAP and SMTP host, username and password to test." }, { status: 400 });
    }
    const result = await testMailboxConnection({
      imapHost: input.imapHost,
      imapPort: input.imapPort,
      imapUser: input.imapUser,
      imapPassword: input.imapPassword,
      imapSecure: input.imapSecure,
      smtpHost: input.smtpHost,
      smtpPort: input.smtpPort,
      smtpUser: input.smtpUser,
      smtpPassword: input.smtpPassword,
      smtpSecure: input.smtpSecure,
    });
    return NextResponse.json({ ok: result.imap.ok && result.smtp.ok, ...result });
  } catch (err) {
    return handleApiError(err, { tag: "[mailboxes/test] POST failed:" });
  }
}
