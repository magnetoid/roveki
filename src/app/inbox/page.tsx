import Link from "next/link";
import { listConversations, inboxChannelCounts, listUnknownMessages, inboxMailHealth } from "@/lib/messaging/inbox";
import { mailFreshness } from "@/lib/messaging/inbox-copy";
import { annotateConversations } from "@/lib/messaging/inbox-state";
import { isAiConfigured, isTwilioConfigured, isTelegramConfigured } from "@/lib/settings";
import { isEmailConfigured } from "@/lib/messaging";
import { requirePageUser } from "@/lib/session";
import { personalMailboxViewer, type MailboxViewer } from "@/lib/email/accounts";
import { listCalls, countCalls } from "@/lib/calls/calls";
import { isPluginEnabled } from "@/lib/plugins";
import { ROLE_SETS } from "@/lib/roles";
import { storeCurrency } from "@/lib/analytics/queries";
import { PageHeader } from "@/components/page-header";
import { PluginDisabled } from "@/components/plugin-disabled";
import { Communications } from "@/components/inbox/communications";
import { CallsPanel } from "@/components/calls/calls-panel";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { htmlToText } from "@/lib/html";
import { formatRelative } from "@/lib/format";
import { channelLabel, ALL_CHANNELS } from "@/lib/channels";

export const dynamic = "force-dynamic";

// "Calls" (plural) reads better than the canonical "Call" in this header line.
const label = (c: string) => (c === "call" ? "Calls" : channelLabel(c));

/** Read-only chronological thread for a sender we couldn't match to a contact.
 * No reply UI — there is no customer to send through yet. */
async function UnknownSenderThread({
  viewer,
  sender,
  channel,
}: {
  viewer: MailboxViewer;
  sender: string;
  channel: string;
}) {
  const msgs = await listUnknownMessages(viewer, channel, sender);
  const displayName = msgs.map((m) => (m.fromAddr ?? "").trim()).find(Boolean) || sender || "Unknown sender";

  return (
    <div className="mx-auto w-full max-w-5xl p-4 sm:p-5 md:p-6">
      <PageHeader
        title={displayName}
        description={`${label(channel)} · ${sender || "no sender id"} · Unknown sender`}
      >
        <Link
          href="/inbox"
          className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs hover:bg-muted/50"
        >
          <RiArrowLeftLine className="size-3.5" /> Back to inbox
        </Link>
      </PageHeader>

      <div className="mb-4 rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
        Not linked to a contact yet.
      </div>

      {msgs.length === 0 ? (
        <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">No messages from this sender.</div>
      ) : (
        <div className="divide-y divide-border/60 rounded-xl border bg-card">
          {msgs.map((m) => (
            <div key={m.id} className="px-4 py-3">
              <div className="mb-1 flex items-baseline gap-2 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  {m.direction === "in" ? (m.fromAddr ?? "").trim() || displayName : "You"}
                </span>
                <span>{formatRelative(m.createdAt)}</span>
                {m.status === "failed" ? <span className="text-destructive">failed</span> : null}
              </div>
              {m.subject ? <div className="text-sm font-medium">{m.subject}</div> : null}
              <p className="whitespace-pre-wrap text-sm">{htmlToText(m.body)}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ channel?: string; sender?: string }>;
}) {
  const me = await requirePageUser();
  const viewer = personalMailboxViewer(me);

  const sp = await searchParams;
  const channel = sp.channel && (ALL_CHANNELS as readonly string[]).includes(sp.channel) ? sp.channel : undefined;

  if (sp.sender !== undefined && channel && channel !== "chat") {
    return <UnknownSenderThread viewer={viewer} sender={sp.sender} channel={channel} />;
  }

  const callsEnabled = await isPluginEnabled("calls");
  if (channel === "call") {
    if (!callsEnabled) return <PluginDisabled title="Calls" name="Calls" />;
    const calls = await listCalls();
    return (
      <div className="mx-auto w-full max-w-5xl p-4 sm:p-5 md:p-6">
        <PageHeader
          title="Calls"
          description="Recorded and logged calls with AI transcripts, summaries and follow-ups."
        >
          <Link
            href="/inbox"
            className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs hover:bg-muted/50"
          >
            <RiArrowLeftLine className="size-3.5" /> Back to conversations
          </Link>
        </PageHeader>
        <CallsPanel initial={calls} />
      </div>
    );
  }

  const [rawConversations, counts, callCount, aiOn, mail, currency, emailOk, twilioOk, telegramOk] =
    await Promise.all([
      listConversations(viewer, {}),
      inboxChannelCounts(viewer),
      callsEnabled ? countCalls() : Promise.resolve(0),
      isAiConfigured(),
      inboxMailHealth(viewer),
      storeCurrency(),
      // Which providers are actually connected. These are credential reads, so
      // the composers — all client components — can never ask them directly;
      // they travel as a prop, the way the campaign builder already receives
      // `channelReady`. Without it a disconnected mailbox or an absent Twilio
      // was only discovered as a 502 after the message had been written.
      isEmailConfigured(),
      isTwilioConfigured(),
      isTelegramConfigured(),
    ]);
  // Annotate with triage state (unread / open-done / assignee) for this viewer.
  const conversations = await annotateConversations(rawConversations, me.id);
  // Call message rows join the hub as a normal channel chip when the plugin is
  // on (the full call log with recordings stays at ?channel=call); otherwise
  // their mirrored rows stay out of the chips entirely.
  const msgCounts = callsEnabled ? counts : counts.filter((c) => c.channel !== "call");

  return (
    <Communications
      initialConversations={conversations}
      channelCounts={msgCounts}
      callsHref={callsEnabled ? "/inbox?channel=call" : null}
      callsCount={callCount}
      me={{ id: me.id, name: me.name ?? me.email }}
      aiConfigured={aiOn}
      // SMS and WhatsApp are the same Twilio connection — one credential set,
      // two senders — so they are ready or not together.
      channelReady={{ email: emailOk, sms: twilioOk, whatsapp: twilioOk, telegram: telegramOk }}
      currency={currency}
      // Same set /orders/drafts guards itself with, so the rail never advertises
      // a quote the reader would be redirected away from.
      canSeeDrafts={(ROLE_SETS.commerceSalesUp as string[]).includes(me.role)}
      // The verdict, not the raw timestamps: the list lives inside a client
      // component, and deciding freshness there would both drift across
      // hydration and read the clock in a render body.
      mailHealth={mailFreshness(mail)}
    />
  );
}
