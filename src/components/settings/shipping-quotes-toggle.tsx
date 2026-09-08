"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";

/**
 * Whether the quote editor offers "Get delivery options for this address".
 *
 * Optimistic, with a rollback: the switch moves the moment it is clicked
 * because that is what a switch is for, but a failed save puts it back rather
 * than leaving the screen claiming a state the server never accepted. A toggle
 * that lies about having saved is worse than one that is slow.
 */
export function ShippingQuotesToggle({ initial }: { initial: boolean }) {
  const [enabled, setEnabled] = useState(initial);
  const [saving, setSaving] = useState(false);

  async function set(next: boolean) {
    const previous = enabled;
    setEnabled(next);
    setSaving(true);
    try {
      const res = await fetch("/api/settings/shipping-quotes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        setEnabled(previous);
        toast.error(d.error ?? "Couldn't save");
        return;
      }
      toast.success(next ? "The quote editor will ask your store" : "The quote editor won't ask your store");
    } catch {
      setEnabled(previous);
      toast.error("Network error — please try again");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-1">
        <div className="text-sm font-medium">Ask my store for delivery prices</div>
        <p className="text-sm text-muted-foreground">
          Puts a <strong>Get delivery options for this address</strong> button on every quote. Your store works out
          the zone, the weight and any free-delivery threshold exactly as checkout would, so it&apos;s the most
          reliable delivery figure available.
        </p>
        <p className="text-sm text-muted-foreground">
          Turn it off if your store can&apos;t price delivery this way — some delivery methods need a real basket and
          can&apos;t answer a question from outside the shop. Your configured rate list and your written delivery
          rules both carry on working either way.
        </p>
      </div>
      <Switch checked={enabled} onCheckedChange={set} disabled={saving} aria-label="Ask my store for delivery prices" />
    </div>
  );
}
