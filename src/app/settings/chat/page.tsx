import { requirePageUser } from "@/lib/session";
import { getChatConfig, publicBaseUrl } from "@/lib/settings";
import { isPluginEnabled } from "@/lib/plugins";
import { PageHeader } from "@/components/page-header";
import { ChatSettings } from "@/components/settings/chat-settings";

export const dynamic = "force-dynamic";

export default async function ChatSettingsPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        Chat settings are restricted to admin users.
      </div>
    );
  }

  const [config, enabled] = await Promise.all([getChatConfig(), isPluginEnabled("livechat")]);
  const appUrl = (await publicBaseUrl()) || "https://your-crm.example.com";

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Live chat"
        description="Set up the website chat widget, customise how it looks, and test it end-to-end in the playground. Visitor conversations appear in Conversations and link to a contact when the visitor gives an email."
      />
      <ChatSettings initial={config} enabled={enabled} appUrl={appUrl} />
    </div>
  );
}
