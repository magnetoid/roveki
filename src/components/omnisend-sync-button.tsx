"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiDownloadCloud2Line, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

/** Starts a read-only Omnisend pull (contacts + gap-fill + campaign stats) in
 *  the background. Calls POST /api/omnisend/sync; progress shows in the banner. */
export function OmnisendSyncButton({
  label = "Pull from Omnisend",
  variant = "outline",
}: {
  label?: string;
  variant?: "default" | "outline" | "secondary";
}) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function run() {
    setBusy(true);
    try {
      const res = await fetch("/api/omnisend/sync", { method: "POST" });
      const d = (await res.json().catch(() => ({}))) as {
        started?: boolean;
        alreadyRunning?: boolean;
        error?: string;
      };
      if (!res.ok) throw new Error(d.error ?? "Omnisend pull failed to start");
      if (d.alreadyRunning) {
        toast.info("An Omnisend pull is already running — progress shows above.");
      } else {
        toast.success("Omnisend pull started", {
          description: "Read-only — progress shows above; you can leave this page.",
        });
      }
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Omnisend pull failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button onClick={run} disabled={busy} size="sm" variant={variant}>
      {busy ? <RiLoader4Line className="animate-spin" /> : <RiDownloadCloud2Line />}
      {label}
    </Button>
  );
}
