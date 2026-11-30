"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarDaysIcon, CloudDownloadIcon, LoaderCircleIcon, SaveIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Admin control for the order-history window (months the full sync pulls; 0 = all).
 *  Saves the setting, and optionally kicks off a full re-import (progress shows in
 *  the sync banner above). */
export function HistoryWindowForm({ current }: { current: number }) {
  const [months, setMonths] = useState(String(current));
  const [busy, setBusy] = useState<null | "save" | "reimport">(null);
  const router = useRouter();

  async function run(reimport: boolean) {
    const n = Number(months);
    if (!Number.isInteger(n) || n < 0) {
      toast.error("Enter a whole number of months (0 = all history).");
      return;
    }
    setBusy(reimport ? "reimport" : "save");
    try {
      const res = await fetch("/api/settings/history-window", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ months: n }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Failed to save the window");

      const label = n === 0 ? "all history" : `${n} months`;
      if (reimport) {
        // Full pipeline: sync (orders + details) → contacts → recompute →
        // segments, in the background. Populates data everywhere, not just RFM.
        const sres = await fetch("/api/pipeline", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ type: "full" }),
        });
        const sd = (await sres.json().catch(() => ({}))) as { alreadyRunning?: boolean; error?: string };
        if (!sres.ok) throw new Error(sd.error ?? "Window saved, but re-import failed to start");
        toast.success(
          sd.alreadyRunning ? `Window saved (${label}) — a sync is already running.` : `Window set to ${label}. Re-importing & rebuilding everything…`,
          { description: "Progress shows above; you can leave this page." },
        );
      } else {
        toast.success(`History window saved: ${label}.`, {
          description: "It applies on the next Full sync + rebuild.",
        });
      }
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <div className="space-y-1.5">
        <Label htmlFor="history-window" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarDaysIcon className="size-3.5" /> History window (months)
        </Label>
        <Input
          id="history-window"
          type="number"
          min={0}
          max={600}
          value={months}
          onChange={(e) => setMonths(e.target.value)}
          className="h-9.5 w-full sm:w-40"
          disabled={busy !== null}
        />
        <p className="text-xs text-muted-foreground">0 = all history · default 24</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => run(false)} disabled={busy !== null}>
          {busy === "save" ? <LoaderCircleIcon className="animate-spin" /> : <SaveIcon />} Save
        </Button>
        <Button size="sm" onClick={() => run(true)} disabled={busy !== null}>
          {busy === "reimport" ? <LoaderCircleIcon className="animate-spin" /> : <CloudDownloadIcon />} Save &amp; re-import full history
        </Button>
      </div>
    </div>
  );
}
