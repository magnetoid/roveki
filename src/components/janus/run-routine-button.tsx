"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { RiLoader4Line, RiRefreshLine } from "@/lib/icons/remix-shim";

/** "Run now" for one routine. Disabled, with the reason, when Janus is not
 * connected — a button that can only fail teaches nothing. */
export function RunRoutineButton({ routine, disabledReason }: { routine: string; disabledReason?: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    try {
      const res = await fetch("/api/janus/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ routine }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.ok) toast.success("Janus has started. What it does will appear below.");
      else toast.error(d.error ?? "Janus could not be started.");
      router.refresh();
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button variant="outline" size="sm" disabled={busy || Boolean(disabledReason)} title={disabledReason ?? undefined} onClick={run}>
      {busy ? <RiLoader4Line className="animate-spin" /> : <RiRefreshLine />} Run now
    </Button>
  );
}
