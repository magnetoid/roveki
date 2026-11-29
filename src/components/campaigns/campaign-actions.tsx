"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleXIcon, CopyIcon, LoaderCircleIcon, MailIcon, RepeatIcon, SendIcon, SquarePenIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { CampaignChannel, CampaignStatus } from "@/lib/campaigns/types";
import { formatNumber } from "@/lib/format";

export function CampaignActions({
  id,
  status,
  channel,
  canSend,
  recipientCount,
}: {
  id: number;
  status: CampaignStatus;
  channel: CampaignChannel;
  canSend: boolean;
  recipientCount: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<null | "send" | "cancel" | "delete" | "resend">(null);

  const call = async (label: string, url: string, method: string, okMsg: string) => {
    setBusy(label);
    try {
      const res = await fetch(url, { method });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? `${label} failed`);
        return;
      }
      toast.success(okMsg);
      if (label === "Delete") router.push("/campaigns");
      else router.refresh();
    } finally {
      setBusy(null);
    }
  };

  const testSend = async () => {
    setBusy("Test");
    try {
      const res = await fetch(`/api/campaigns/${id}/test`, { method: "POST" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(d.error ?? "Test send failed");
      else toast.success(`Test sent to ${d.to}`);
    } finally {
      setBusy(null);
    }
  };

  // Duplicate / resend now create the draft server-side and drop straight into
  // the full-screen builder (no more composer round-trip).
  const duplicate = async (label: string, resend: boolean) => {
    setBusy(label);
    try {
      const res = await fetch(`/api/campaigns/${id}/duplicate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resend }),
      });
      const d = (await res.json().catch(() => ({}))) as { id?: number; error?: string };
      if (res.ok && d.id) router.push(`/campaigns/${d.id}/build`);
      else toast.error(d.error ?? `${label} failed`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === "draft" ? (
        <Button size="sm" render={<Link href={`/campaigns/${id}/build`} />}>
          <SquarePenIcon className="size-4" /> Open builder
        </Button>
      ) : null}

      <Button variant="outline" size="sm" onClick={testSend} disabled={busy !== null}>
        {busy === "Test" ? <LoaderCircleIcon className="size-4 animate-spin" /> : <MailIcon className="size-4" />}
        Send test to me
      </Button>

      {canSend && ["draft", "scheduled"].includes(status) ? (
        <Button size="sm" onClick={() => setConfirming("send")} disabled={busy !== null}>
          {busy === "Send" ? <LoaderCircleIcon className="size-4 animate-spin" /> : <SendIcon className="size-4" />}
          Send now
        </Button>
      ) : null}

      {canSend && ["scheduled", "sending"].includes(status) ? (
        <Button variant="outline" size="sm" onClick={() => setConfirming("cancel")} disabled={busy !== null}>
          <CircleXIcon className="size-4" /> Cancel
        </Button>
      ) : null}

      <Button variant="outline" size="sm" onClick={() => duplicate("Duplicate", false)} disabled={busy !== null}>
        {busy === "Duplicate" ? <LoaderCircleIcon className="size-4 animate-spin" /> : <CopyIcon className="size-4" />} Duplicate
      </Button>

      {canSend && channel === "email" && ["sent", "partial"].includes(status) ? (
        <Button variant="outline" size="sm" onClick={() => setConfirming("resend")} disabled={busy !== null}>
          {busy === "Resend" ? <LoaderCircleIcon className="size-4 animate-spin" /> : <RepeatIcon className="size-4" />} Resend to non-openers
        </Button>
      ) : null}

      {canSend && ["draft", "canceled"].includes(status) ? (
        <Button variant="ghost" size="sm" onClick={() => setConfirming("delete")} disabled={busy !== null}>
          <Trash2Icon className="size-4" /> Delete
        </Button>
      ) : null}

      <ConfirmDialog
        open={confirming === "send"}
        title="Send this campaign now?"
        description={
          recipientCount > 0
            ? `Sending starts immediately for up to ${formatNumber(recipientCount)} recipients (opt-outs are skipped). This can't be recalled.`
            : "The audience will be materialized from the segment and sending starts immediately. This can't be recalled."
        }
        confirmLabel="Send now"
        onConfirm={() => call("Send", `/api/campaigns/${id}/schedule`, "POST", "Sending started")}
        onClose={() => setConfirming(null)}
      />
      <ConfirmDialog
        open={confirming === "cancel"}
        title="Cancel this campaign?"
        description="Recipients not yet messaged will be skipped. Already-sent messages can't be recalled."
        confirmLabel="Cancel campaign"
        destructive
        onConfirm={() => call("Cancel", `/api/campaigns/${id}/cancel`, "POST", "Campaign canceled")}
        onClose={() => setConfirming(null)}
      />
      <ConfirmDialog
        open={confirming === "delete"}
        title="Delete this campaign?"
        description="The campaign and its recipient log are removed permanently."
        confirmLabel="Delete"
        destructive
        onConfirm={() => call("Delete", `/api/campaigns/${id}`, "DELETE", "Campaign deleted")}
        onClose={() => setConfirming(null)}
      />
      <ConfirmDialog
        open={confirming === "resend"}
        title="Resend to non-openers?"
        description="This drafts a fresh campaign targeting everyone who didn't open or click this one (unsubscribes excluded). Best practice: wait ~3 days after the original and change the subject line — you'll do both in the builder before anything sends."
        confirmLabel="Draft the resend"
        onConfirm={() => {
          setConfirming(null);
          void duplicate("Resend", true);
        }}
        onClose={() => setConfirming(null)}
      />
    </div>
  );
}
