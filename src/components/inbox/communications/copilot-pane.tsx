"use client";

import { useState } from "react";
import { toast } from "sonner";
import { RiLoader4Line, RiLightbulbLine, RiMagicLine, RiArrowRightLine, RiArrowRightSLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { KaishaAvatar } from "@/components/kaisha-avatar";
import { useBranding } from "@/components/branding-provider";
import { channelMeta as chan } from "@/lib/channels";
import { cn } from "@/lib/utils";
import type { ConversationContext } from "@/lib/messaging/inbox";
import type { Sentiment } from "@/lib/agent/conversation-copilot";
import { conversationRef } from "@/lib/messaging/inbox-ref";
import type { Selection } from "./types";
import { ContextRail } from "./context-rail";

interface Insight {
  summary: string;
  sentiment: Sentiment;
  nextAction: string;
  suggestedChannel: string;
  draftReply: string;
}

const SENTIMENT_STYLE: Record<Sentiment, { label: string; cls: string; emoji: string }> = {
  positive: { label: "Positive", cls: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400", emoji: "🙂" },
  neutral: { label: "Neutral", cls: "bg-muted text-muted-foreground", emoji: "😐" },
  negative: { label: "Negative", cls: "bg-rose-500/10 text-rose-700 dark:text-rose-400", emoji: "🙁" },
};

/**
 * The AI copilot rail — the star of the redesigned inbox. On demand it reads the
 * whole conversation and returns a summary, the customer's sentiment, a next
 * best action, the best reply channel, and a draft reply the rep can drop into
 * the composer (read + approve-to-write — nothing is auto-sent). The CRM context
 * (value, health, tags) lives beneath it.
 */
export function CopilotPane({
  selection,
  context,
  aiConfigured,
  onUseDraft,
  onCollapse,
}: {
  selection: Selection;
  context: ConversationContext | null;
  aiConfigured: boolean;
  onUseDraft: (text: string, channel: string) => void;
  /** When provided, a collapse button appears in the header (the rail can hide). */
  onCollapse?: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [insight, setInsight] = useState<Insight | null>(null);
  const kaishaName = useBranding().aiName || "Kaisha";

  const canRun = selection.mode === "conversation";

  async function run() {
    if (selection.mode !== "conversation" || loading) return;
    setLoading(true);
    try {
      const ref = conversationRef(selection.conv);
      const res = await fetch("/api/conversations/copilot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: ref.kind,
          customerKey: selection.conv.customerKey,
          channel: selection.conv.channel,
          sender: selection.conv.sender,
          sessionId: selection.conv.sessionId,
        }),
      });
      const d = (await res.json().catch(() => ({}))) as Partial<Insight> & { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Couldn't analyse this conversation");
      setInsight({
        summary: d.summary ?? "",
        sentiment: (d.sentiment as Sentiment) ?? "neutral",
        nextAction: d.nextAction ?? "",
        suggestedChannel: d.suggestedChannel ?? "email",
        draftReply: d.draftReply ?? "",
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't analyse this conversation");
    } finally {
      setLoading(false);
    }
  }

  const sent = insight ? SENTIMENT_STYLE[insight.sentiment] : null;

  return (
    <div className="flex flex-col">
      {/* Copilot card */}
      <div className="border-b bg-gradient-to-b from-violet-500/[0.07] to-transparent p-4">
        <div className="mb-3 flex items-center gap-2">
          <KaishaAvatar className="size-7 rounded-lg" />
          <div className="text-sm font-semibold">{kaishaName}</div>
          <div className="ml-auto flex items-center gap-2">
            {insight ? (
              <button
                type="button"
                onClick={run}
                disabled={loading}
                className="text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                {loading ? "…" : "Refresh"}
              </button>
            ) : null}
            {onCollapse ? (
              <button
                type="button"
                onClick={onCollapse}
                title={`Collapse ${kaishaName}`}
                aria-label={`Collapse ${kaishaName}`}
                className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <RiArrowRightSLine className="size-4" />
              </button>
            ) : null}
          </div>
        </div>

        {!aiConfigured ? (
          <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
            Turn on AI in <span className="font-medium text-foreground">Settings → AI APIs</span> to get a summary, sentiment
            and a drafted reply for every conversation.
          </p>
        ) : !canRun ? (
          <p className="text-xs text-muted-foreground">Open a conversation to analyse it.</p>
        ) : !insight ? (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              Get a summary, the customer&apos;s mood, the next best step and a ready-to-edit reply.
            </p>
            <Button size="sm" className="w-full" onClick={run} disabled={loading}>
              {loading ? <RiLoader4Line className="size-4 animate-spin" /> : <RiMagicLine className="size-4" />}
              {loading ? "Reading the thread…" : "Analyse conversation"}
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Sentiment + suggested channel */}
            <div className="flex flex-wrap items-center gap-1.5">
              {sent ? (
                <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", sent.cls)}>
                  {sent.emoji} {sent.label}
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">
                Reply by {chan(insight.suggestedChannel).label}
              </span>
            </div>

            {/* Summary */}
            <p className="text-sm leading-relaxed">{insight.summary}</p>

            {/* Next best action */}
            {insight.nextAction ? (
              <div className="flex items-start gap-2 rounded-lg border bg-card p-2.5 text-xs">
                <RiLightbulbLine className="mt-px size-4 shrink-0 text-amber-500" />
                <div>
                  <div className="font-medium text-foreground">Next best action</div>
                  <div className="text-muted-foreground">{insight.nextAction}</div>
                </div>
              </div>
            ) : null}

            {/* Draft reply */}
            {insight.draftReply ? (
              <div className="rounded-lg border p-2.5">
                <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Suggested reply</div>
                <p className="mb-2 whitespace-pre-wrap text-xs leading-relaxed text-foreground/90">{insight.draftReply}</p>
                <Button
                  size="xs"
                  className="w-full"
                  onClick={() => {
                    onUseDraft(insight.draftReply, insight.suggestedChannel);
                    toast.success("Draft added to the composer — review before sending");
                  }}
                >
                  Use this draft <RiArrowRightLine className="size-3.5" />
                </Button>
              </div>
            ) : null}
            <p className="text-[10px] text-muted-foreground">AI can be wrong — always read before you send.</p>
          </div>
        )}
      </div>

      {/* CRM context beneath the copilot */}
      {context ? <ContextRail context={context} /> : null}
    </div>
  );
}
