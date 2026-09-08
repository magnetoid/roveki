"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiDeleteBinLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

/** Delete a deal (confirm inline), then return to the pipeline list. The API
 * enforces owner/creator-or-admin permission. */
export function DeleteDealButton({ dealId }: { dealId: number }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  async function del() {
    setBusy(true);
    try {
      const res = await fetch(`/api/deals/${dealId}`, { method: "DELETE" });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Could not delete the deal");
      toast.success("Deal deleted");
      router.push("/deals");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete the deal");
      setBusy(false);
    }
  }

  if (confirming) {
    return (
      <span className="inline-flex items-center gap-2 text-sm">
        <span className="text-muted-foreground">Delete this deal?</span>
        <Button
          size="sm"
          variant="outline"
          className="border-destructive/40 text-destructive hover:bg-destructive/10"
          onClick={del}
          disabled={busy}
        >
          {busy ? <RiLoader4Line className="size-4 animate-spin" /> : <RiDeleteBinLine className="size-4" />}
          Delete
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>
          Cancel
        </Button>
      </span>
    );
  }
  return (
    <Button size="sm" variant="ghost" className="text-destructive hover:bg-destructive/10" onClick={() => setConfirming(true)}>
      <RiDeleteBinLine className="size-4" /> Delete deal
    </Button>
  );
}
