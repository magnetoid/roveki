"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { RiDeleteBinLine, RiLoader4Line } from "@/lib/icons/remix-shim";

/**
 * Clear one cache namespace (or all of them).
 *
 * No confirmation dialog on purpose: this cannot lose anything. Every value
 * behind it is derived from the database and recomputed on the next read, so the
 * worst case is a few slower page loads. Asking "are you sure?" for an action
 * with no downside trains people to click through the dialogs that matter.
 *
 * It does refresh the page afterwards, so the counts on screen reflect what just
 * happened rather than leaving stale numbers under a success message.
 */
export function CacheControls({ namespace, label }: { namespace: string; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [pending, startTransition] = useTransition();

  async function clear() {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/cache/clear", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ namespace }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? `Couldn't clear the cache (HTTP ${res.status})`);
      }
      toast.success(`Cleared ${label}`);
      startTransition(() => router.refresh());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't clear the cache");
    }
    setBusy(false);
  }

  const working = busy || pending;
  return (
    <Button type="button" variant="outline" size="sm" onClick={clear} disabled={working}>
      {working ? <RiLoader4Line className="size-4 animate-spin" /> : <RiDeleteBinLine className="size-4" />}
      Clear
    </Button>
  );
}
