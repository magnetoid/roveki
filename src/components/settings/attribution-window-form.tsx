"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LoaderCircleIcon, SaveIcon, TimerIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Admin control for the revenue-attribution window — orders placed within N
 * days of an email click count toward that email's campaign/automation. */
export function AttributionWindowForm({ current }: { current: number }) {
  const [daysValue, setDaysValue] = useState(String(current));
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function saveDays() {
    const n = Number(daysValue);
    if (!Number.isInteger(n) || n < 1 || n > 30) {
      toast.error("Enter a whole number of days (1–30).");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/settings/attribution-window", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ days: n }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Failed to save");
      toast.success(`Attribution window saved: ${n} day${n === 1 ? "" : "s"}.`, {
        description: "Campaign and automation revenue reports use it immediately.",
      });
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <div className="space-y-1.5">
        <Label htmlFor="attribution-window" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <TimerIcon className="size-3.5" /> Attribution window (days)
        </Label>
        <Input
          id="attribution-window"
          type="number"
          min={1}
          max={30}
          value={daysValue}
          onChange={(e) => setDaysValue(e.target.value)}
          className="h-9.5 w-full sm:w-40"
          disabled={busy}
        />
        <p className="text-xs text-muted-foreground">
          Orders placed within this many days of an email click count as that email&rsquo;s revenue · default 5
        </p>
      </div>
      <Button size="sm" variant="outline" onClick={saveDays} disabled={busy}>
        {busy ? <LoaderCircleIcon className="animate-spin" /> : <SaveIcon />} Save
      </Button>
    </div>
  );
}
