"use client";

/** Settings → Chat: configure the embeddable live-chat widget (site key +
 * appearance + behaviour), copy the embed snippet, toggle the plugin, and jump to
 * the in-app playground. Publishable values only — nothing secret leaves the server. */
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import {
  RiLoader4Line,
  RiSaveLine,
  RiRefreshLine,
  RiChat1Line,
  RiFlaskLine,
  RiInboxLine,
} from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CopyButton } from "@/components/ui/copy-button";
import { PluginToggle } from "@/components/admin/plugin-toggle";
import type { ChatWidgetConfig } from "@/lib/settings";

function genKey(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function ChatSettings({
  initial,
  enabled,
  appUrl,
}: {
  initial: ChatWidgetConfig;
  enabled: boolean;
  appUrl: string;
}) {
  const router = useRouter();
  const [siteKey, setSiteKey] = useState(initial.key ?? "");
  const [greeting, setGreeting] = useState(initial.greeting);
  const [accent, setAccent] = useState(initial.accentColor);
  const [launcher, setLauncher] = useState(initial.launcherText ?? "");
  const [requireEmail, setRequireEmail] = useState(initial.requireEmail);
  const [showOnMobile, setShowOnMobile] = useState(initial.showOnMobile);
  const [saving, setSaving] = useState(false);

  const key = siteKey.trim();
  const snippet = `<script src="${appUrl}/api/widget/embed" data-key="${key || "YOUR_SITE_KEY"}" async></script>`;

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/settings/credentials", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chatWidgetKey: key,
          chatGreeting: greeting.trim(),
          chatAccentColor: accent,
          chatLauncherText: launcher.trim(),
          chatRequireEmail: requireEmail ? "true" : "false",
          chatShowOnMobile: showOnMobile ? "true" : "false",
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error ?? "Save failed");
      }
      toast.success("Chat settings saved");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  const inputCls =
    "h-9 w-full rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className="space-y-6">
      {/* Status + plugin toggle */}
      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
          <div>
            <CardTitle className="text-base">Live chat widget</CardTitle>
            <CardDescription>
              {enabled
                ? key
                  ? "Live — the widget shows on your website and conversations land in Conversations."
                  : "On, but no site key yet. Add a site key below to activate the widget."
                : "The plugin is off — the website widget is hidden. Turn it on to serve chat."}
            </CardDescription>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="text-xs text-muted-foreground">{enabled ? "Enabled" : "Disabled"}</span>
            <PluginToggle id="livechat" enabled={enabled} label="Live chat" />
          </div>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" render={<Link href="/chat/playground" />}>
            <RiFlaskLine className="size-4" /> Open chat playground
          </Button>
          <Button variant="outline" size="sm" render={<Link href="/inbox?channel=chat" />}>
            <RiInboxLine className="size-4" /> View chats in Conversations
          </Button>
        </CardContent>
      </Card>

      {/* Site key */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Site key</CardTitle>
          <CardDescription>
            A publishable key that appears in your website&rsquo;s HTML and authorizes the widget. Any
            hard-to-guess string works — or generate one.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="flex gap-2">
            <input
              value={siteKey}
              onChange={(e) => setSiteKey(e.target.value)}
              placeholder="e.g. 9f3c1a…"
              className={inputCls}
              spellCheck={false}
            />
            <Button type="button" variant="outline" size="sm" onClick={() => setSiteKey(genKey())}>
              <RiRefreshLine className="size-4" /> Generate
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Appearance & behaviour */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Appearance &amp; behaviour</CardTitle>
          <CardDescription>How the widget looks and behaves on your website.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-1.5">
            <Label htmlFor="chat-greeting">Header greeting</Label>
            <input
              id="chat-greeting"
              value={greeting}
              onChange={(e) => setGreeting(e.target.value)}
              placeholder="Chat with us"
              maxLength={60}
              className={inputCls}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="chat-launcher">Launcher label (optional)</Label>
            <input
              id="chat-launcher"
              value={launcher}
              onChange={(e) => setLauncher(e.target.value)}
              placeholder="e.g. Questions? — leave blank for just the bubble"
              maxLength={40}
              className={inputCls}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="chat-accent">Accent colour</Label>
            <div className="flex items-center gap-3">
              <input
                id="chat-accent"
                type="color"
                value={accent}
                onChange={(e) => setAccent(e.target.value)}
                className="h-9 w-14 cursor-pointer rounded-md border bg-background p-1"
              />
              <span className="font-mono text-sm text-muted-foreground">{accent}</span>
              {/* Live launcher preview */}
              <span className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
                Preview
                <span
                  className="flex size-9 items-center justify-center rounded-full text-white shadow"
                  style={{ backgroundColor: accent }}
                >
                  <RiChat1Line className="size-4" />
                </span>
              </span>
            </div>
          </div>

          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              checked={requireEmail}
              onChange={(e) => setRequireEmail(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              <span className="text-sm font-medium">Require an email before chatting</span>
              <span className="block text-xs text-muted-foreground">
                Visitors must enter an email in the pre-chat form — better for linking chats to contacts.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              checked={showOnMobile}
              onChange={(e) => setShowOnMobile(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              <span className="text-sm font-medium">Show on mobile screens</span>
              <span className="block text-xs text-muted-foreground">
                Uncheck to hide the widget on small screens (under 640px wide).
              </span>
            </span>
          </label>

          <Button onClick={save} disabled={saving}>
            {saving ? <RiLoader4Line className="animate-spin" /> : <RiSaveLine />} Save chat settings
          </Button>
        </CardContent>
      </Card>

      {/* Embed snippet */}
      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
          <div>
            <CardTitle className="text-base">Embed snippet</CardTitle>
            <CardDescription>Paste this just before <code>&lt;/body&gt;</code> on your website.</CardDescription>
          </div>
          <CopyButton text={snippet} label="Copy" />
        </CardHeader>
        <CardContent>
          <pre className="overflow-x-auto rounded-md border bg-muted/40 p-3 text-xs">
            <code>{snippet}</code>
          </pre>
          {!key ? (
            <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
              Set and save a site key first — the snippet needs it to authorize.
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
