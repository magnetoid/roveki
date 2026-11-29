"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiLoader4Line, RiSaveLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { UserPreferences } from "@/lib/crm/preferences-constants";

export function PreferencesForm({ initial }: { initial: UserPreferences }) {
  const router = useRouter();
  const [receiveDigest, setReceiveDigest] = useState(initial.receiveDigest ?? true);
  const [defaultChannel, setDefaultChannel] = useState(initial.defaultChannel ?? "email");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/settings/preferences", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ receiveDigest, defaultChannel }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error ?? "Save failed");
      }
      toast.success("Preferences saved");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle className="text-base">Sending &amp; digest</CardTitle>
        <CardDescription>These apply only to your account. Appearance lives in Settings → Account.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={receiveDigest}
            onChange={(e) => setReceiveDigest(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            <span className="text-sm font-medium">Daily digest email</span>
            <span className="block text-xs text-muted-foreground">
              Email me my open tasks and due reorders each morning.
            </span>
          </span>
        </label>

        <div className="grid gap-1.5">
          <Label htmlFor="pref-channel">Default reply channel</Label>
          <select
            id="pref-channel"
            value={defaultChannel}
            onChange={(e) => setDefaultChannel(e.target.value)}
            className="h-9 w-48 rounded-lg border bg-background px-2 text-sm"
          >
            <option value="email">Email</option>
            <option value="sms">SMS</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="telegram">Telegram</option>
          </select>
        </div>

        <Button onClick={save} disabled={saving}>
          {saving ? <RiLoader4Line className="animate-spin" /> : <RiSaveLine />} Save preferences
        </Button>
      </CardContent>
    </Card>
  );
}
