"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiCalculatorLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import type { RecomputeResult } from "@/lib/analytics/recompute";

export function RecomputeButton({ variant = "outline" }: { variant?: "default" | "outline" | "secondary" }) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function run() {
    setBusy(true);
    const toastId = toast.loading("Recomputing analytics…");
    try {
      const res = await fetch("/api/recompute", { method: "POST" });
      const data = (await res.json()) as RecomputeResult & { error?: string };
      if (!res.ok || data.status === "error") throw new Error(data.error ?? "Recompute failed");
      toast.success(`Recomputed ${data.counts.customers ?? 0} customers`, {
        id: toastId,
        description: `${(data.durationMs / 1000).toFixed(1)}s`,
      });
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Recompute failed", { id: toastId });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button onClick={run} disabled={busy} size="sm" variant={variant}>
      {busy ? <RiLoader4Line className="animate-spin" /> : <RiCalculatorLine />}
      Recompute
    </Button>
  );
}
