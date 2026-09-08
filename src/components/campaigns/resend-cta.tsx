"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiSendPlaneLine, RiLoader4Line, RiCalendarScheduleLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

/**
 * Post-send growth loop: the "Resend to non-openers" nudge on a finished email
 * campaign's report. Primary action opens a resend draft in the wizard;
 * secondary (manager+) creates it AND schedules it 3 days out in one go —
 * two writes, so a partial failure is surfaced honestly.
 */
export function ResendCta({
  campaignId,
  nonOpeners,
  canSend,
}: {
  campaignId: number;
  nonOpeners: number;
  canSend: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<null | "open" | "schedule">(null);

  async function createResend(): Promise<number | null> {
    const res = await fetch(`/api/campaigns/${campaignId}/duplicate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resend: true }),
    });
    const d = (await res.json().catch(() => ({}))) as { id?: number; error?: string };
    if (!res.ok || !d.id) {
      toast.error(d.error ?? "Couldn't create the resend");
      return null;
    }
    return d.id;
  }

  async function openInWizard() {
    setBusy("open");
    try {
      const id = await createResend();
      if (id) router.push(`/campaigns/${id}/build`);
    } finally {
      setBusy(null);
    }
  }

  async function createAndSchedule() {
    setBusy("schedule");
    try {
      const id = await createResend();
      if (!id) return;
      const when = new Date(Date.now() + 3 * 86_400_000);
      const res = await fetch(`/api/campaigns/${id}/schedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduledAt: when.toISOString() }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !d.ok) {
        // The draft exists but didn't schedule — say so and take them to it.
        toast.error(d.error ?? "Draft created, but scheduling failed — open it to schedule.");
        router.push(`/campaigns/${id}/build`);
        return;
      }
      toast.success(`Resend scheduled for ${when.toLocaleString()}`);
      router.push(`/campaigns/${id}`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 p-4">
      <RiSendPlaneLine className="size-5 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">
          Resend to {nonOpeners.toLocaleString("en-GB")} non-opener{nonOpeners === 1 ? "" : "s"}
        </div>
        <p className="text-xs text-muted-foreground">
          Wait at least 3 days and change the subject — resends to fresh eyes typically add ~10% more opens.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={openInWizard} disabled={busy !== null}>
          {busy === "open" ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSendPlaneLine className="size-4" />}
          Set up resend
        </Button>
        {canSend ? (
          <Button size="sm" variant="outline" onClick={createAndSchedule} disabled={busy !== null}>
            {busy === "schedule" ? <RiLoader4Line className="size-4 animate-spin" /> : <RiCalendarScheduleLine className="size-4" />}
            Schedule +3 days
          </Button>
        ) : null}
      </div>
    </div>
  );
}
