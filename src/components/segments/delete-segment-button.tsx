"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiDeleteBinLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export function DeleteSegmentButton({ id, name }: { id: number; name: string }) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const router = useRouter();

  async function del() {
    setBusy(true);
    try {
      const res = await fetch(`/api/segments/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      toast.success("Segment deleted");
      router.push("/segments");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setConfirming(true)} disabled={busy}>
        {busy ? <RiLoader4Line className="animate-spin" /> : <RiDeleteBinLine />}
        Delete
      </Button>
      <ConfirmDialog
        open={confirming}
        title={`Delete segment “${name}”?`}
        description="This cannot be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={del}
        onClose={() => setConfirming(false)}
      />
    </>
  );
}
