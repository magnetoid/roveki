"use client";

/** Notifications settings page — the same per-user notification + chat-presence
 * preferences as the avatar Quick-settings popup, saved immediately and mirrored to
 * localStorage so the bell + avatar pick them up. Web Push opt-in sits above (its own
 * component). */
import { useState } from "react";
import { toast } from "sonner";
import { BellIcon } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { writeClientPrefs, playNotifyBlip, readClientPrefs } from "@/lib/user/client-prefs";
import type { UserPreferences } from "@/lib/crm/preferences-constants";

/** Thin shim onto the app-wide Switch so this page matches every other toggle. */
function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return <Switch checked={checked} onCheckedChange={onChange} />;
}

function Row({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1">
      <div className="min-w-0">
        <div className="text-sm font-medium">{title}</div>
        {description ? <div className="text-xs text-muted-foreground">{description}</div> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <div className="text-xs font-semibold text-muted-foreground">{children}</div>;
}

export function NotificationsSettings({ initial }: { initial: UserPreferences }) {
  const [notifyToast, setNotifyToast] = useState(initial.notifyToast ?? true);
  const [notifySound, setNotifySound] = useState(initial.notifySound ?? false);
  const [webPush, setWebPush] = useState(initial.webPushEnabled ?? true);
  const [availability, setAvailability] = useState(initial.chatAvailability ?? "online");
  const [autoAssign, setAutoAssign] = useState(initial.chatAutoAssign ?? false);

  /** Persist a partial change: mirror the client-read prefs (bell/avatar read
   * these synchronously from localStorage) and POST the same subset. */
  function persist(patch: Partial<{ notifyToast: boolean; notifySound: boolean; webPushEnabled: boolean; chatAvailability: string; chatAutoAssign: boolean }>) {
    const merged = { notifyToast, notifySound, chatAvailability: availability, ...patch };
    writeClientPrefs({ notifySound: merged.notifySound, notifyToast: merged.notifyToast, chatAvailability: merged.chatAvailability });
    fetch("/api/settings/preferences", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    })
      .then((r) => {
        if (!r.ok) throw new Error();
      })
      .catch(() => toast.error("Couldn't save — try again"));
  }

  function testNotification() {
    const p = readClientPrefs();
    if (p.notifySound) playNotifyBlip();
    if (p.notifyToast) toast("New message", { description: "This is how a notification will look." });
    else toast.success("Toasts are off — turn them on to see the pop-up.");
  }

  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle className="text-base">Notifications & chat presence</CardTitle>
        <CardDescription>These apply only to your account — set them how you like and they stay that way.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <SectionLabel>In-app notifications</SectionLabel>
        <Row title="Notification toast" description="Pop a toast when a new notification arrives. The bell always keeps a record either way.">
          <Toggle
            checked={notifyToast}
            onChange={(v) => {
              setNotifyToast(v);
              persist({ notifyToast: v });
            }}
          />
        </Row>
        <Row title="Notification sound" description="Play a short sound for new notifications.">
          <Toggle
            checked={notifySound}
            onChange={(v) => {
              setNotifySound(v);
              persist({ notifySound: v });
            }}
          />
        </Row>

        <div className="h-px bg-border" />

        <SectionLabel>Browser notifications</SectionLabel>
        <Row
          title="Send notifications to my browser"
          description="Get browser/desktop pop-ups even when the CRM isn't open. Enable them per device using the control above; turn this off to pause them on every device at once."
        >
          <Toggle
            checked={webPush}
            onChange={(v) => {
              setWebPush(v);
              persist({ webPushEnabled: v });
            }}
          />
        </Row>

        <div className="h-px bg-border" />

        <SectionLabel>Chat presence</SectionLabel>
        <Row title="Chat availability" description="Shown as a dot on your avatar for the team.">
          <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
            {(["online", "away"] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => {
                  setAvailability(v);
                  persist({ chatAvailability: v });
                }}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm font-medium capitalize outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                  availability === v ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {v}
              </button>
            ))}
          </div>
        </Row>
        <Row title="Claim chats I reply to" description="Assign a website chat to me when I first reply.">
          <Toggle
            checked={autoAssign}
            onChange={(v) => {
              setAutoAssign(v);
              persist({ chatAutoAssign: v });
            }}
          />
        </Row>

        <Button variant="outline" size="sm" onClick={testNotification}>
          <BellIcon className="size-4" /> Send test notification
        </Button>
      </CardContent>
    </Card>
  );
}
