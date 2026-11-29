"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { RiCheckLine, RiCloseLine, RiLoader4Line } from "@/lib/icons/remix-shim";

/**
 * Approve or decline one of Janus's proposals.
 *
 * Approve is one click, as the owner asked — the card above it already shows
 * exactly what will happen. Decline asks for an optional note first, because
 * Janus reads that note and it is how it learns not to ask again.
 */
export function ProposalDecision({ id }: { id: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [declining, setDeclining] = useState(false);
  const [note, setNote] = useState("");

  async function decide(decision: "approve" | "reject") {
    setBusy(decision);
    try {
      const res = await fetch(`/api/janus/proposals/${id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision, note: note.trim() || undefined }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.ok) toast.success(decision === "approve" ? "Approved and done" : "Declined");
      else toast.error(d.error ?? "That did not work.");
      router.refresh();
    } catch {
      toast.error("Could not reach the server. Nothing was changed.");
    } finally {
      setBusy(null);
    }
  }

  if (declining) {
    return (
      <div className="space-y-2">
        <label className="block text-xs font-medium text-muted-foreground" htmlFor={`decline-note-${id}`}>
          Why not? Janus reads this, so it can avoid asking again. Optional.
        </label>
        <textarea
          id={`decline-note-${id}`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
          rows={2}
          className="w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="e.g. We spoke to them yesterday."
        />
        <div className="flex gap-2">
          <Button variant="destructive" size="sm" disabled={busy !== null} onClick={() => decide("reject")}>
            {busy === "reject" ? <RiLoader4Line className="animate-spin" /> : <RiCloseLine />} Decline
          </Button>
          <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => setDeclining(false)}>
            Back
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={busy !== null} onClick={() => decide("approve")}>
        {busy === "approve" ? <RiLoader4Line className="animate-spin" /> : <RiCheckLine />} Approve
      </Button>
      <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => setDeclining(true)}>
        Decline
      </Button>
    </div>
  );
}
