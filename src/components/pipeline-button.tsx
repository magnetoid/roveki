"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiFlowChart, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import type { PipelineResult } from "@/lib/pipeline";

export function PipelineButton() {
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function run() {
    setBusy(true);
    const t = toast.loading("Running full pipeline (sync → recompute → segments → push)…");
    try {
      const res = await fetch("/api/pipeline", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "incremental" }),
      });
      const data = (await res.json()) as PipelineResult & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Pipeline failed");
      const pushed = data.push ? data.push.segments : 0;
      toast.success(
        `Recompute ${data.recompute.status} · ${data.segments.members} memberships · ${pushed} segments pushed` +
          (data.skipped.length ? ` · skipped: ${data.skipped.join(", ")}` : ""),
        { id: t },
      );
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Pipeline failed", { id: t });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button onClick={run} disabled={busy} size="sm">
      {busy ? <RiLoader4Line className="animate-spin" /> : <RiFlowChart />}
      Run full pipeline
    </Button>
  );
}
