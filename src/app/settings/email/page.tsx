import Link from "next/link";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { listMyMailboxes } from "@/lib/email/accounts";
import { MyMailboxes } from "@/components/email/my-mailboxes";
import { SignatureEditor } from "@/components/email/signature-editor";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const dynamic = "force-dynamic";

/** Personal Mail tab. Calendar and Tasks now live on their own account tabs — this
 * page is just the per-user inbox connection + signature. */
export default async function MailSettingsPage() {
  const user = await requirePageUser();
  const mailboxes = await listMyMailboxes(user.id);

  return (
    <div>
      <Link href="/" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <RiArrowLeftLine className="size-4" /> Back
      </Link>

      <div className="max-w-2xl space-y-10">
        {/* Personal email */}
        <section className="space-y-3">
          <div>
            <h2 className="text-14p5 font-semibold">Personal email</h2>
            <p className="text-sm text-muted-foreground">
              Connect your own Gmail / Google Workspace (or other) mailbox to send and receive email from inside the CRM. Your
              personal mailbox is fully isolated in Conversations — only you see it, not other operators or admins. The shared
              company inbox (Settings → Connectors) stays visible to everyone. Emails to/from a specific contact still appear on
              that contact&rsquo;s page.
            </p>
          </div>
          <MyMailboxes initial={mailboxes} />
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Email signature</CardTitle>
              <CardDescription>
                Appended to the emails you send from the CRM — the HTML signature on formatted emails, the plain-text one on
                plain emails.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <SignatureEditor initialHtml={user.signatureHtml ?? ""} initialText={user.signatureText ?? ""} />
            </CardContent>
          </Card>
        </section>
      </div>
    </div>
  );
}
