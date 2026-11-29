import Link from "next/link";
import { RiArrowLeftLine, RiSettings3Line } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { getChatConfig } from "@/lib/settings";
import { isPluginEnabled } from "@/lib/plugins";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { ChatPlayground } from "@/components/chat/chat-playground";

export const dynamic = "force-dynamic";

export default async function ChatPlaygroundPage() {
  const me = await requirePageUser();

  const [cfg, enabled] = await Promise.all([getChatConfig(), isPluginEnabled("livechat")]);
  const isAdmin = me.role === "admin";

  return (
    <div className="mx-auto w-full max-w-5xl">
      <Link
        href="/inbox?channel=chat"
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <RiArrowLeftLine className="size-4" /> Conversations
      </Link>
      <PageHeader
        title="Chat playground"
        description="Test the live-chat widget end-to-end without leaving the CRM. Play the visitor on the left and reply as staff on the right — messages travel through the exact public API your website uses, and the session shows up in Conversations."
      >
        {isAdmin ? (
          <Button variant="outline" size="sm" render={<Link href="/settings/chat" />}>
            <RiSettings3Line className="size-4" /> Chat settings
          </Button>
        ) : null}
      </PageHeader>

      {!cfg.configured ? (
        <div className="rounded-xl border bg-card p-6 text-sm">
          <p className="font-medium">Chat isn&rsquo;t set up yet.</p>
          <p className="mt-1 text-muted-foreground">
            {isAdmin
              ? "Add a site key in Settings → Chat to enable the widget, then come back to test it."
              : "Ask an admin to set up the live-chat widget in Settings → Chat."}
          </p>
          {isAdmin ? (
            <Button className="mt-3" size="sm" render={<Link href="/settings/chat" />}>
              <RiSettings3Line className="size-4" /> Go to Chat settings
            </Button>
          ) : null}
        </div>
      ) : !enabled ? (
        <div className="rounded-lg border border-amber-300/60 bg-amber-50 p-6 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
          <p className="font-medium">The Live chat plugin is turned off.</p>
          <p className="mt-1">
            The widget is hidden on your website and the chat API is disabled, so a live test can&rsquo;t run. Turn the plugin
            on {isAdmin ? "in Settings → Chat" : "(ask an admin)"} to serve chat and test it here.
          </p>
          {isAdmin ? (
            <Button className="mt-3" size="sm" render={<Link href="/settings/chat" />}>
              <RiSettings3Line className="size-4" /> Go to Chat settings
            </Button>
          ) : null}
        </div>
      ) : (
        <ChatPlayground siteKey={cfg.key!} greeting={cfg.greeting} accent={cfg.accentColor} />
      )}
    </div>
  );
}
