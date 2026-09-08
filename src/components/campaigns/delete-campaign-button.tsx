"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiDeleteBinLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

/** Delete a campaign (DELETE /api/campaigns/:id — manager+, audited). The API only
 * allows drafts and canceled campaigns, so the caller should render this only for
 * those statuses; the server error is still surfaced if it slips through. */
export function DeleteCampaignButton({ id, name }: { id: number; name: string }) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const router = useRouter();

  async function del() {
    setBusy(true);
    try {
      const res = await fetch(`/api/campaigns/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error ?? "Delete failed");
      }
      toast.success("Campaign deleted");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground hover:text-rose-600 dark:hover:text-rose-400"
        onClick={() => setConfirming(true)}
        disabled={busy}
        title="Delete campaign"
        aria-label={`Delete campaign ${name}`}
      >
        {busy ? <RiLoader4Line className="animate-spin" /> : <RiDeleteBinLine />}
      </Button>
      <ConfirmDialog
        open={confirming}
        title={`Delete campaign “${name}”?`}
        description="This permanently removes the draft campaign. This cannot be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={del}
        onClose={() => setConfirming(false)}
      />
    </>
  );
}
