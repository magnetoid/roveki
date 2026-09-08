"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiFlaskLine, RiLoader4Line, RiSaveLine, RiSendPlaneLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { PushResult } from "@/lib/omnisend/push";

export function PushControls({
  segmentId,
  omnisendTag,
  pushEnabled,
  pushProperties,
  pushEvent,
  omnisendConfigured,
}: {
  segmentId: number;
  omnisendTag: string;
  pushEnabled: boolean;
  pushProperties: boolean;
  pushEvent: string | null;
  omnisendConfigured: boolean;
}) {
  const router = useRouter();
  const [tag, setTag] = useState(omnisendTag);
  const [enabled, setEnabled] = useState(pushEnabled);
  const [props, setProps] = useState(pushProperties);
  const [event, setEvent] = useState(pushEvent ?? "");
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<"dry" | "push" | null>(null);

  async function saveConfig() {
    setSaving(true);
    try {
      const res = await fetch(`/api/segments/${segmentId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          omnisendTag: tag,
          pushEnabled: enabled,
          pushProperties: props,
          pushEvent: event.trim() || null,
        }),
      });
      if (!res.ok) throw new Error("Save failed");
      toast.success("Omnisend settings saved");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function run(dryRun: boolean) {
    setBusy(dryRun ? "dry" : "push");
    const t = toast.loading(dryRun ? "Computing diff…" : "Pushing to Omnisend…");
    try {
      const res = await fetch(`/api/segments/${segmentId}/push`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dryRun }),
      });
      const data = (await res.json()) as PushResult & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Push failed");
      if (dryRun) {
        toast.info(
          `Dry run: +${data.toAdd} tag, −${data.toRemove} untag, ${data.toRefresh} refresh (${data.members} members)`,
          { id: t },
        );
      } else {
        toast.success(
          `Tagged ${data.tagsAdded}, untagged ${data.tagsRemoved}, properties ${data.propertiesUpdated}, events ${data.eventsSent}${data.failed ? `, ${data.failed} failed` : ""}`,
          { id: t },
        );
        router.refresh();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Push failed", { id: t });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Omnisend push</CardTitle>
      </CardHeader>
      {/* Horizontal band (full page width at the bottom of a segment's page):
          inputs side by side, toggles + actions on one closing row. */}
      <CardContent className="space-y-4">
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="grid content-start gap-2">
            <Label htmlFor="tag">Tag</Label>
            <Input id="tag" value={tag} onChange={(e) => setTag(e.target.value)} className="font-mono text-sm" />
            <p className="text-xs text-muted-foreground">
              Members get this tag in Omnisend. Build a segment/automation that filters on it.
            </p>
          </div>

          <div className="grid content-start gap-2">
            <Label htmlFor="event">Custom event (optional)</Label>
            <Input
              id="event"
              value={event}
              onChange={(e) => setEvent(e.target.value)}
              placeholder="e.g. replenishment_due"
              className="font-mono text-sm"
            />
            <p className="text-xs text-muted-foreground">
              Best-effort: fires this event per member to trigger automations.
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t pt-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-6">
            <label htmlFor="props" className="flex items-center gap-2 text-sm">
              <Switch id="props" checked={props} onCheckedChange={setProps} />
              Write custom properties (RFM, lifecycle, next order…)
            </label>
            <label htmlFor="enabled" className="flex items-center gap-2 text-sm">
              <Switch id="enabled" checked={enabled} onCheckedChange={setEnabled} />
              Include in scheduled auto-push
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={saveConfig} disabled={saving}>
              {saving ? <RiLoader4Line className="animate-spin" /> : <RiSaveLine />} Save settings
            </Button>
            <Button variant="secondary" size="sm" onClick={() => run(true)} disabled={busy !== null}>
              {busy === "dry" ? <RiLoader4Line className="animate-spin" /> : <RiFlaskLine />} Dry run
            </Button>
            <Button size="sm" onClick={() => run(false)} disabled={busy !== null || !omnisendConfigured}>
              {busy === "push" ? <RiLoader4Line className="animate-spin" /> : <RiSendPlaneLine />} Push to Omnisend
            </Button>
          </div>
        </div>
        {!omnisendConfigured ? (
          <p className="text-xs text-amber-600">
            Add an Omnisend API key in .env.local to enable live push. Dry run works without it.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
