"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const EXAMPLE = `Free delivery on orders over £250 (before VAT).
Under £250: £8.95 to mainland UK.
Scottish Highlands, Northern Ireland, Isle of Man: £14.95.
Next-day before 12pm: £12.50 anywhere on the mainland.
Anything over 15kg: add £6 per extra parcel.`;

/**
 * The delivery-rules editor.
 *
 * A plain textarea on purpose. The point of this feature is that you paste the
 * terms you already have — a structured rule builder would either fail to
 * express a real rate card or take an afternoon to fill in, and both defeat it.
 */
export function ShippingPolicyForm({ initial, max }: { initial: string; max: number }) {
  const [policy, setPolicy] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [savedValue, setSavedValue] = useState(initial);

  const dirty = policy !== savedValue;
  const over = policy.length > max;

  async function save() {
    if (over) return;
    setSaving(true);
    try {
      const res = await fetch("/api/settings/shipping-policy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ policy }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(d.error ?? "Couldn't save");
        return;
      }
      setSavedValue(policy);
      toast.success(policy.trim() ? "Delivery rules saved" : "Delivery rules cleared");
    } catch {
      toast.error("Network error — please try again");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <textarea
        value={policy}
        onChange={(e) => setPolicy(e.target.value)}
        rows={10}
        placeholder={EXAMPLE}
        className="w-full resize-y rounded-lg border bg-background px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={save} disabled={saving || !dirty || over}>
          {saving ? "Saving…" : "Save delivery rules"}
        </Button>
        {!policy.trim() && !dirty ? (
          <Button
            variant="outline"
            onClick={() => setPolicy(EXAMPLE)}
            // Only offered on an empty policy: it is a starting point to edit,
            // never something to overwrite real rules with.
          >
            Start from an example
          </Button>
        ) : null}
        <span className={cn("text-xs tabular-nums", over ? "font-medium text-rose-600" : "text-muted-foreground")}>
          {policy.length.toLocaleString()} / {max.toLocaleString()}
        </span>
        {over ? (
          <span className="text-xs text-rose-600">
            Too long to send with every suggestion — trim it to the rules that actually decide a price.
          </span>
        ) : dirty ? (
          <span className="text-xs text-amber-600">Unsaved changes</span>
        ) : null}
      </div>
    </div>
  );
}
