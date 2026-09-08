import Link from "next/link";
import { notFound } from "next/navigation";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { getSession, sessionMessages } from "@/lib/chat/chat";
import { customerExistsForEmail } from "@/lib/crm/contacts";
import { PageHeader } from "@/components/page-header";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { Badge } from "@/components/ui/badge";
import { ChatConversation } from "@/components/customers/chat-conversation";
import { SaveAsContact } from "@/components/customers/save-as-contact";
import { PluginDisabled } from "@/components/plugin-disabled";
import { isPluginEnabled } from "@/lib/plugins";
import { requirePageUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function ChatThreadPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePageUser();
  if (!(await isPluginEnabled("livechat"))) return <PluginDisabled title="Chat" name="Live chat" />;
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();

  const session = await getSession(id);
  if (!session) notFound();
  const messages = await sessionMessages(id);

  const who = session.visitorName || session.visitorEmail || "Anonymous visitor";
  const sub = [session.visitorEmail, session.pageUrl].filter(Boolean).join(" · ");

  // Chat-visitor → lead: offer to save the visitor when their email isn't a customer yet.
  const canSaveAsContact =
    !session.customerKey &&
    Boolean(session.visitorEmail) &&
    !(await customerExistsForEmail(session.visitorEmail));

  return (
    <div className="space-y-4">
      <SetBreadcrumb label={who} />
      <div>
        <Link
          href="/chat"
          className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <RiArrowLeftLine className="size-4" /> Live chat
        </Link>
        <PageHeader title={who} description={sub || undefined}>
          {session.customerKey ? (
            <Link href={`/contacts/${encodeURIComponent(session.customerKey)}`}>
              <Badge variant="outline" className="cursor-pointer">Open Customer 360</Badge>
            </Link>
          ) : null}
          {canSaveAsContact && session.visitorEmail ? (
            <SaveAsContact sessionId={id} email={session.visitorEmail} name={session.visitorName} />
          ) : null}
        </PageHeader>
      </div>

      <ChatConversation sessionId={id} messages={messages} status={session.status} />
    </div>
  );
}
