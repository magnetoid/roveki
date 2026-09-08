"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

/** Admin control on Settings → Tracking & popups: require the plugin-signed
 * hourly token on every tracking event. OFF by default — turn on once the
 * store's WordPress plugin is ≥ 1.7.1, or events from older plugins (and any
 * non-WordPress page using the raw snippet) will be refused. */
export function TrackSignatureToggle({ initial, paired }: { initial: boolean; paired: boolean }) {
  const [on, setOn] = useState(initial);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);

  async function apply(next: boolean) {
    setSaving(true);
    try {
      const res = await fetch("/api/settings/tracking", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requireSignature: next }),
      });
      if (!res.ok) throw new Error();
      setOn(next);
      toast.success(next ? "Unsigned tracking events will now be refused." : "Signature enforcement turned off.");
    } catch {
      toast.error("Could not update the setting.");
    } finally {
      setSaving(false);
      setConfirming(false);
    }
  }

  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border bg-card p-4">
      <div className="min-w-0">
        <div className="text-sm font-medium">Require signed events</div>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {on
            ? "Only events carrying the store’s hourly-signed token are accepted. This stops anyone reusing a leaked or copied site key from elsewhere — a determined attacker would have to re-fetch your live store every hour, which is detectable and rate-limited. It is not a per-visitor signature."
            : "Events are accepted with the publishable site key alone. Turn this on (plugin ≥ 1.7.1) so a leaked key can’t be used to inject fake visitor activity from outside the site."}
          {!paired ? " Pair the WordPress plugin first — without it no page can produce a signature." : ""}
        </p>
      </div>
      <Switch
        checked={on}
        disabled={saving || (!paired && !on)}
        onCheckedChange={(v) => (v ? setConfirming(true) : void apply(false))}
        aria-label="Require signed tracking events"
      />

      <ConfirmDialog
        open={confirming}
        title="Require signed tracking events?"
        description="Events without a valid signature will be refused. Before turning this on: the store's plugin must be ≥ 1.7.1 (Settings → Connectors → WordPress shows its version), pages cached BEFORE that update carry no token until the page cache refreshes (the plugin refreshes tokens on live pages automatically), and any non-WordPress page using the raw snippet will stop tracking. Refused events are visible in the server logs (tag: track)."
        confirmLabel="Require signatures"
        onConfirm={() => apply(true)}
        onClose={() => setConfirming(false)}
      />
    </div>
  );
}
