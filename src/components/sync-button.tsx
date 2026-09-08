"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiDownloadCloud2Line, RiLoader4Line, RiRefreshLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { SYNC_STARTED_EVENT } from "@/components/sync-status";

export function SyncButton({
  type = "incremental",
  label,
  variant = "default",
}: {
  type?: "full" | "incremental";
  label?: string;
  variant?: "default" | "outline" | "secondary";
}) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function run() {
    setBusy(true);
    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type }),
      });
      const data = (await res.json()) as { started?: boolean; alreadyRunning?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Failed to start sync");
      if (data.alreadyRunning) {
        toast.info("A sync is already running — progress shows above.");
      } else {
        toast.success(`${type === "full" ? "Full sync" : "Sync"} started`, {
          description: "Progress shows above — you can leave this page.",
        });
      }
      // Wake the progress banner now. router.refresh() re-renders the server
      // tree but does NOT remount SyncStatus, so its pending idle timer would
      // otherwise leave the banner blank for up to a minute — and a short sync
      // could start and finish entirely between two polls.
      window.dispatchEvent(new Event(SYNC_STARTED_EVENT));
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start sync");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button onClick={run} disabled={busy} size="sm" variant={variant}>
      {busy ? (
        <RiLoader4Line className="animate-spin" />
      ) : type === "full" ? (
        <RiDownloadCloud2Line />
      ) : (
        <RiRefreshLine />
      )}
      {label ?? (type === "full" ? "Full sync" : "Sync now")}
    </Button>
  );
}
