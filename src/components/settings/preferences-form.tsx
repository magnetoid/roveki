"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LoaderCircleIcon, SaveIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { UserPreferences } from "@/lib/crm/preferences-constants";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";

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
        <Label className="items-start gap-3 font-normal leading-normal">
          <Checkbox
            checked={receiveDigest}
            onCheckedChange={(c) => setReceiveDigest(c)}
            className="mt-0.5"
          />
          <span>
            <span className="text-sm font-medium">Daily digest email</span>
            <span className="block text-xs text-muted-foreground">
              Email me my open tasks and due reorders each morning.
            </span>
          </span>
        </Label>

        <div className="grid gap-1.5">
          <Label htmlFor="pref-channel">Default reply channel</Label>
          <NativeSelect
            id="pref-channel"
            value={defaultChannel}
            onChange={(e) => setDefaultChannel(e.target.value)}
            className="w-48"
          >
            <NativeSelectOption value="email">Email</NativeSelectOption>
            <NativeSelectOption value="sms">SMS</NativeSelectOption>
            <NativeSelectOption value="whatsapp">WhatsApp</NativeSelectOption>
            <NativeSelectOption value="telegram">Telegram</NativeSelectOption>
          </NativeSelect>
        </div>

        <Button onClick={save} disabled={saving}>
          {saving ? <LoaderCircleIcon className="animate-spin" /> : <SaveIcon />} Save preferences
        </Button>
      </CardContent>
    </Card>
  );
}
