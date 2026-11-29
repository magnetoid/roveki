"use client";

import { useState } from "react";
import { toast } from "sonner";
import { RiSparkling2Line, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

/**
 * AI copy affordances for the campaign wizard. Rendered only when AI is
 * configured (aiOn prop upstream). Output always lands in the draft for the
 * human to edit — nothing is auto-sent.
 */

export function SubjectIdeas({
  campaignId,
  campaignName,
  currentSubject,
  audienceName,
  bodyText,
  mode,
  onApply,
}: {
  campaignId: number;
  campaignName: string;
  currentSubject: string;
  audienceName?: string;
  bodyText?: string;
  mode: "fresh" | "ab" | "resend";
  onApply: (subject: string) => void;
}) {
  const [ideas, setIdeas] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function fetchIdeas() {
    setBusy(true);
    try {
      const res = await fetch("/api/campaigns/assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "subjects", campaignId, campaignName, currentSubject, audienceName, bodyText, mode }),
      });
      const d = (await res.json().catch(() => ({}))) as { subjects?: string[]; error?: string };
      if (!res.ok || !d.subjects) throw new Error(d.error ?? "Couldn't get ideas");
      setIdeas(d.subjects);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't get ideas");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <Button size="sm" variant="outline" onClick={fetchIdeas} disabled={busy}>
        {busy ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSparkling2Line className="size-4 text-primary" />}
        {mode === "ab" ? "Suggest a B subject" : "Suggest subjects"}
      </Button>
      {ideas.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {ideas.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onApply(s)}
              title="Use this subject"
              className="rounded-full border bg-muted/40 px-2.5 py-1 text-xs transition-colors hover:border-primary hover:bg-primary/5"
            >
              {s}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function DraftWithAi({
  campaignId,
  campaignName,
  audienceName,
  onApply,
}: {
  campaignId: number;
  campaignName: string;
  audienceName?: string;
  onApply: (draft: { subject: string; html: string }) => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);

  async function draft() {
    if (!prompt.trim()) {
      toast.error("Describe what the email should say.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/campaigns/assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "body", campaignId, campaignName, audienceName, prompt }),
      });
      const d = (await res.json().catch(() => ({}))) as { subject?: string; html?: string; error?: string };
      if (!res.ok || !d.subject || !d.html) throw new Error(d.error ?? "Couldn't draft the email");
      onApply({ subject: d.subject, html: d.html });
      toast.success("Draft applied — refine it in the designer.");
      setPrompt("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't draft the email");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-dashed p-3">
      <div className="flex items-center gap-1.5 text-sm font-medium">
        <RiSparkling2Line className="size-4 text-primary" /> Draft with AI
      </div>
      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        rows={2}
        placeholder="e.g. Announce the new spring peel range to clinics, friendly but professional, one clear call to action"
        className="w-full resize-y rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">Writes a first draft in your brand voice — you edit before anything sends.</p>
        <Button size="sm" onClick={draft} disabled={busy}>
          {busy ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSparkling2Line className="size-4" />} Draft
        </Button>
      </div>
    </div>
  );
}
